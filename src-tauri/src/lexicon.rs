//! 遇见本：你查过的每个词都会住进这里。
//! 之后它每一次出现在你的屏幕上（网页、视频字幕、PDF、游戏……），Glance 都会认出来，
//! 记下「第几次遇见」和遇见时的那句话——你的屏幕就是你的课本。
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BinaryHeap, HashMap, HashSet};
use std::path::PathBuf;
use std::time::{Duration, Instant};

#[path = "wordbook.rs"]
pub mod wordbook;
#[path = "review_load.rs"]
pub mod review_load;
#[path = "review_planner.rs"]
pub mod review_planner;
#[path = "exam_plan.rs"]
pub mod exam_plan;
#[path = "review_reminder.rs"]
pub mod review_reminder;
#[path = "achievements.rs"]
pub mod achievements;
#[path = "writing.rs"]
mod writing;
#[path = "cause_practice.rs"]
pub mod cause_practice;
#[path = "leech.rs"]
pub mod leech;
#[path = "confusion.rs"]
pub mod confusion;
#[path = "review_decks.rs"]
pub mod review_decks;
#[path = "review_focus.rs"]
pub mod review_focus;
#[path = "sentence_practice.rs"]
pub mod sentence_practice;
#[path = "word_parts.rs"]
pub mod word_parts;
#[path = "spelling_race.rs"]
pub mod spelling_race;
#[path = "collocations.rs"]
pub mod collocations;
#[path = "listening.rs"]
pub mod listening;
#[path = "reading.rs"]
pub mod reading;
#[path = "check_ins.rs"]
pub mod check_ins;
#[path = "backlog.rs"]
pub mod backlog;
#[path = "retention.rs"]
pub mod retention;
#[path = "calibration.rs"]
pub mod calibration;
#[path = "dictation.rs"]
pub mod dictation;

const MAX_SIGHTINGS: usize = 6;
/// 每条词条最多 10 个标签、每个标签最多 24 字符
const MAX_TAGS: usize = 10;
const MAX_TAG_LEN: usize = 24;
/// scan 命中的落盘节流：距上次写盘不足这个间隔就只记脏标记，
/// 留给后台检查/隐藏窗口/退出时兜底，免得字幕镜每秒刷盘
const FLUSH_INTERVAL: Duration = Duration::from_secs(15);

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Sighting {
    pub sentence: String,
    pub app: String,
    pub ts: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReviewEvent {
    pub ts: u64,
    /// Gap to the previous grade of this card. None predates tracking, zero has no usable pair.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub elapsed_secs: Option<u64>,
    /// Again is the only incorrect rating. Hard, Good and Easy count as correct.
    pub correct: bool,
    /// Same classification as the study plan, before applying this grade.
    /// Older ratings cannot be classified from today's card state.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub new_word: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct Entry {
    pub word: String,
    /// 一句话释义（列表里展示）
    pub gloss: String,
    /// 模型给出的完整词典内容
    pub definition: String,
    /// 在屏幕上遇见的次数（含第一次查询）
    pub encounters: u32,
    pub added: u64,
    pub last_seen: u64,
    pub sightings: Vec<Sighting>,
    /// First recorded transition to mastery. Zero means unknown or not yet mastered.
    #[serde(default)]
    pub mastered_at: u64,
    /// 回响（间隔复习）阶段，0..=INTERVALS.len()
    pub stage: u8,
    /// 下次该回响的时间（秒）
    pub due: u64,
    /// 主动复习次数
    pub reviews: u32,
    /// 被真实遇见「顺便复习」的次数
    pub echoes: u32,
    /// 你的笔记/助记（v0.6.3+，旧文件缺省为空）
    pub note: String,
    /// 标签：小写、去重、≤10 个、每个 ≤24 字符
    pub tags: Vec<String>,
    /// 星标收藏
    pub starred: bool,
    /// 已归档（掌握/搁置）：退出回响队列，屏幕上仍会被认出
    pub archived: bool,
    /// SM-2 难度系数（v0.6.4+，旧文件缺省 2.5，收敛 1.3..=3.0）
    #[serde(default = "default_ease")]
    pub ease: f32,
    /// 当前复习间隔（天）。0 且旧版 stage > 0 时载入后按旧间隔表播种
    #[serde(default)]
    pub interval_days: f32,
    /// 彻底遗忘（Again）次数（v0.6.4+）
    #[serde(default)]
    pub lapses: u32,
    /// 最近一次选择「忘了」的 UTC 时间。0 表示当前不在错题本。
    #[serde(default)]
    pub last_forgot: u64,
    /// 最近一次错题复习后的连续正确次数，达到 WRONG_BOOK_CLEAR_STREAK 后移出错题本。
    #[serde(default)]
    pub correct_streak: u8,
    /// Consecutive Again ratings since tracking began. Lifetime lapses cannot reconstruct this.
    #[serde(default)]
    pub miss_streak: u32,
    /// Explicitly selected for practice from dictation history. Never invent lapses.
    #[serde(default)]
    pub dictation_drill: bool,
    /// A reading quiz brought this word into the queue. Cleared by the next rating.
    pub reading_quiz: bool,
    /// 最近一次评分，供错题本显示。
    #[serde(default)]
    pub last_grade: String,
    /// Used only to measure the next same-card interval, never inferred from its due date.
    pub last_reviewed: u64,
    /// Observed Again resets from above one day since the last recovery.
    pub interval_setbacks: u32,
    /// Owns the archive flag only while suspended by the repair plan.
    pub leech_suspended: bool,
}

/// 回响间隔（天）：1, 2, 4, 7, 15, 30, 60, 120——旧版 stage 即该表下标，
/// 现在只用于新旧数据换算与自然遇见的轻量进阶
const INTERVALS: [u64; 8] = [1, 2, 4, 7, 15, 30, 60, 120];
const DAY: u64 = 86_400;
/// SM-2 难度系数上下限与默认值
const EASE_MIN: f32 = 1.3;
const EASE_MAX: f32 = 3.0;
const DEFAULT_EASE: f32 = 2.5;
/// 复习间隔上限（天）
const INTERVAL_CAP: f32 = 365.0;
/// 每日复习目标：默认 15，收敛 5..=100
const DEFAULT_GOAL: u32 = 15;
const ROUND_LIMIT: usize = 30;
const GOAL_MIN: u32 = 5;
const GOAL_MAX: u32 = 100;
const WRONG_BOOK_CLEAR_STREAK: u8 = 3;
const STUBBORN_MIN_LAPSES: u32 = 3;
const REPEAT_MIN_MISSES: u32 = 2;
/// daily_counts 只保留最近这些天的记录
const KEEP_DAYS: i64 = 120;

fn default_ease() -> f32 {
    DEFAULT_EASE
}

fn interval(stage: u8) -> u64 {
    INTERVALS[(stage as usize).min(INTERVALS.len() - 1)] * DAY
}

fn clamp_ease(ease: f32) -> f32 {
    ease.clamp(EASE_MIN, EASE_MAX)
}

/// 词条里存储的难度系数：缺失/非法值回退 2.5，再收敛到 1.3..=3.0
fn effective_ease(e: &Entry) -> f32 {
    if e.ease <= 0.0 {
        DEFAULT_EASE
    } else {
        clamp_ease(e.ease)
    }
}

/// 词条当前间隔（天）：新字段缺失时按旧版 stage 从间隔表播种
/// （stage 是 INTERVALS 下标：stage 2 = 正在等 4 天）
fn effective_interval(e: &Entry) -> f32 {
    if e.interval_days > 0.0 {
        e.interval_days
    } else if e.stage > 0 {
        INTERVALS[(e.stage as usize).min(INTERVALS.len() - 1)] as f32
    } else {
        0.0
    }
}

/// 间隔天数 → 旧版 stage（仅作进度展示与掌握门槛：间隔 ≥120 天即毕业）
fn stage_from_interval(days: f32) -> u8 {
    INTERVALS.iter().filter(|&&i| (i as f32) <= days).count() as u8
}

impl Entry {
    fn meaning(&self) -> &str {
        let gloss = self.gloss.trim();
        if gloss.is_empty() { self.definition.trim() } else { gloss }
    }

    pub fn mastered(&self) -> bool {
        self.stage as usize >= INTERVALS.len()
    }

    fn is_due_at(&self, t: u64) -> bool {
        self.due <= t && !self.archived && !self.mastered()
    }

    fn is_new(&self) -> bool {
        self.reviews == 0 && self.echoes == 0
    }

    fn matches_queue_tag(&self, tag: Option<&str>) -> bool {
        let Some(tag) = tag else { return true };
        let labels = normalize_tags(&self.tags);
        if tag == " " {
            labels.is_empty()
        } else {
            labels.iter().any(|label| label == tag)
        }
    }

    /// 旧数据入场修正：ease 缺失补 2.5、收敛范围；
    /// interval_days 为 0 且旧版 stage>0 时按旧间隔表播种
    fn migrate_schedule(&mut self) {
        self.archived |= self.leech_suspended;
        self.ease = effective_ease(self);
        self.interval_days = effective_interval(self);
    }
}

/// 回响四档评分：忘了 / 模糊 / 记得 / 很简单
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReviewGrade {
    Again,
    Hard,
    Good,
    Easy,
}

impl ReviewGrade {
    pub fn parse(s: &str) -> Option<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "again" => Some(Self::Again),
            "hard" => Some(Self::Hard),
            "good" => Some(Self::Good),
            "easy" => Some(Self::Easy),
            _ => None,
        }
    }

    fn as_str(self) -> &'static str {
        match self {
            Self::Again => "again",
            Self::Hard => "hard",
            Self::Good => "good",
            Self::Easy => "easy",
        }
    }
}

/// SM-2 纯排程：给定词条当前状态与评分，返回 (新 ease, 新间隔天数)。
/// 不读写词条——lapses、stage、due 的落库由调用方负责。
pub fn next_schedule(e: &Entry, grade: ReviewGrade) -> (f32, f32) {
    let ease = effective_ease(e);
    let prev = effective_interval(e);
    match grade {
        ReviewGrade::Again => (clamp_ease(ease - 0.20), 1.0),
        ReviewGrade::Hard => (clamp_ease(ease - 0.15), (prev.max(1.0) * 1.2).max(1.0)),
        ReviewGrade::Good => {
            let iv = if e.reviews == 0 {
                1.0
            } else if e.reviews == 1 {
                3.0
            } else {
                (prev * ease).max(prev + 1.0).min(INTERVAL_CAP)
            };
            (ease, iv)
        }
        ReviewGrade::Easy => {
            let iv = if e.reviews == 0 {
                4.0
            } else {
                (prev * ease * 1.3).max(prev + 2.0).min(INTERVAL_CAP)
            };
            (clamp_ease(ease + 0.15), iv)
        }
    }
}

/// 四档评分各自的下次间隔（天，取整），给复习按钮做下标
#[derive(Debug, Clone, Serialize, Default)]
pub struct IntervalPreview {
    pub again: f32,
    pub hard: f32,
    pub good: f32,
    pub easy: f32,
}

pub fn preview_intervals(e: &Entry) -> IntervalPreview {
    preview_at_percent(e, 100)
}

fn preview_at_percent(e: &Entry, percent: u8) -> IntervalPreview {
    IntervalPreview {
        again: next_schedule(e, ReviewGrade::Again).1.round(),
        hard: next_schedule(e, ReviewGrade::Hard).1.round(),
        good: calibration::schedule(e, ReviewGrade::Good, percent).1.round(),
        easy: calibration::schedule(e, ReviewGrade::Easy, percent).1.round(),
    }
}

/// Opening a round only needs the daily counters, not a second scan of the book.
#[derive(Debug, Serialize)]
pub struct ReviewProgress {
    pub today_reviewed: u32,
    pub daily_goal: u32,
    pub current_streak: u32,
}

#[derive(Debug, Serialize)]
pub struct ReviewRound {
    pub cards: Vec<ReviewCard>,
    pub progress: ReviewProgress,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plan: Option<RoundPlan>,
}

/// The schedule and exports still describe every due word. These counts
/// describe what can actually be rated in this order under today's limits.
#[derive(Debug, Default, Serialize)]
pub struct RoundPlan {
    eligible: usize,
    blocked_new: Option<String>,
    blocked_review: Option<String>,
}

/// Direct review only needs the current batch and the count across all tags.
#[derive(Debug, Serialize)]
pub struct WeakQueue {
    pub as_of: u64,
    pub ready_count: usize,
    pub round: ReviewRound,
}

/// Stats needs the complete ranking, but no answers until an explicit copy.
#[derive(Debug, Default, Serialize, Deserialize)]
pub struct WeakSnapshot {
    as_of: u64,
    next_due: Option<u64>,
    items: Vec<WeakItem>,
}

#[derive(Debug, Serialize, Deserialize)]
struct WeakItem {
    word: String,
    due: u64,
    stage: u8,
}

/// One snapshot for the list and its first round. Only the first batch needs
/// definitions and sightings. Later words are never sent as playable cards.
#[derive(Debug, Serialize)]
pub struct TodayQueue {
    pub as_of: u64,
    pub next_due: Option<u64>,
    pub ready_count: usize,
    pub items: Vec<QueueItem>,
    pub round: ReviewRound,
}

struct RankedQueue<'a> {
    ranked: Vec<(f64, &'a Entry, f32)>,
    ready_count: usize,
    next_due: Option<u64>,
}

#[derive(Debug, Serialize)]
pub struct QueueItem {
    pub word: String,
    pub reading_quiz: bool,
    pub due: u64,
    pub interval_days: f32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plan_blocked: Option<bool>,
}

/// The webview supplies the local calendar boundary. The schedule and tag
/// membership must still match the live entry under the lexicon lock.
#[derive(Debug, Deserialize)]
pub struct OverdueCheck {
    pub before: u64,
    pub due: u64,
    pub tag: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct ReviewCard {
    pub word: String,
    pub reading_quiz: bool,
    pub gloss: String,
    pub definition: String,
    pub encounters: u32,
    pub added: u64,
    pub stubborn: bool,
    pub sightings: Vec<Sighting>,
    pub preview: IntervalPreview,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repeat: Option<RepeatCheck>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub leech_check: Option<ReviewMarker>,
}

#[derive(Debug, Serialize, Deserialize, PartialEq)]
pub struct RepeatCheck {
    misses: u32,
    reviews: u32,
    due: String,
    early: bool,
}

impl RepeatCheck {
    fn at(e: &Entry, t: u64) -> Self {
        Self { misses: e.miss_streak, reviews: e.reviews, due: e.due.to_string(), early: e.due > t }
    }
}

/// One scheduled occurrence, shared by focus carry-over and custom deck ratings.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ReviewMarker {
    word: String,
    added: u64,
    due: u64,
    reviews: u32,
}

impl ReviewMarker {
    fn from_entry(entry: &Entry) -> Self {
        Self {
            word: entry.word.clone(),
            added: entry.added,
            due: entry.due,
            reviews: entry.reviews,
        }
    }

    fn matches(&self, entry: &Entry) -> bool {
        !entry.archived
            && !entry.mastered()
            && entry.word == self.word
            && entry.added == self.added
            && entry.due == self.due
            && entry.reviews == self.reviews
    }
}

enum GradeMode {
    Deck(review_decks::Deck, ReviewMarker),
    Practice,
    Due,
    Any,
    Repeat(RepeatCheck),
}

/// The wrong-answer book clears after a streak. Lifetime lapses survive it.
#[derive(Clone, Copy)]
pub enum ReviewFocus {
    Wrong,
    Stubborn,
    Repeat,
}

impl ReviewFocus {
    fn includes(self, e: &Entry) -> bool {
        if e.archived || e.mastered() {
            return false;
        }
        match self {
            Self::Wrong => e.last_forgot > 0,
            Self::Stubborn => e.lapses >= STUBBORN_MIN_LAPSES,
            Self::Repeat => e.miss_streak >= REPEAT_MIN_MISSES || e.dictation_drill,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct FocusBookItem {
    pub word: String,
    pub gloss: String,
    pub last_forgot: u64,
    pub forgot_count: u32,
    pub last_grade: String,
    pub correct_streak: u8,
    pub miss_streak: u32,
    pub dictation_drill: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub enum GradeError {
    Stale,
    Save,
    NewLimit,
    ReviewLimit,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub struct TagLimits {
    pub new_limit: u32,
    pub review_limit: u32,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize)]
struct TagUsage {
    new_done: u32,
    review_done: u32,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct PlanDay {
    utc_day: u64,
    counts: BTreeMap<String, TagUsage>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
struct StudyPlans {
    limits: BTreeMap<String, TagLimits>,
    day: PlanDay,
}

#[derive(Debug, Serialize)]
pub struct TagPlanProgress {
    tag: String,
    #[serde(flatten)]
    limits: TagLimits,
    #[serde(flatten)]
    usage: TagUsage,
}

impl StudyPlans {
    fn is_empty(&self) -> bool {
        self.limits.is_empty() && self.day.counts.is_empty()
    }

    fn usage(&self, tag: &str, t: u64) -> TagUsage {
        if self.day.utc_day == t / DAY {
            self.day.counts.get(tag).copied().unwrap_or_default()
        } else {
            TagUsage::default()
        }
    }

    fn progress(&self, t: u64) -> Vec<TagPlanProgress> {
        self.limits.iter().map(|(tag, &limits)| TagPlanProgress {
            tag: tag.clone(), limits, usage: self.usage(tag, t),
        }).collect()
    }

    fn blocked<'a>(&self, tags: &'a [String], new: bool, t: u64) -> Option<&'a String> {
        tags.iter().find(|tag| {
            self.limits.get(*tag).is_some_and(|limit| {
                let usage = self.usage(tag, t);
                if new { usage.new_done >= limit.new_limit } else { usage.review_done >= limit.review_limit }
            })
        })
    }

    // Count the tags at rating time. Editing a limit or recreating a plan
    // later today must not erase work that was already saved.
    fn record(&mut self, tags: Vec<String>, new: bool, t: u64) {
        if self.day.utc_day != t / DAY {
            self.day = PlanDay { utc_day: t / DAY, ..Default::default() };
        }
        for tag in tags {
            let usage = self.day.counts.entry(tag).or_default();
            let count = if new { &mut usage.new_done } else { &mut usage.review_done };
            *count = count.saturating_add(1);
        }
    }
}

/// 回响复习的学习统计（顶栏胶囊 / 周报共用）
#[derive(Debug, Clone, Serialize, Default)]
pub struct EchoStats {
    /// Present only on a successful rating reply, never loaded from disk.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub undo_id: Option<String>,
    pub due_count: usize,
    /// 今天已完成的复习数
    pub today_reviewed: u32,
    /// 每日复习目标（5..=100）
    pub daily_goal: u32,
    /// 当前连续复习天数（今天没复习时从昨天算起）
    pub current_streak: u32,
    /// 历史最长连续天数
    pub best_streak: u32,
    /// 掌握分布（已归档不计入 total_active）：interval ≥120 天
    pub mastered_count: usize,
    /// 复习过（含自然遇见）但还没毕业
    pub learning_count: usize,
    /// 收进来后一次都没复习过
    pub new_count: usize,
    /// 未归档词条总数
    pub total_active: usize,
}

const FORECAST_DAYS: usize = 14;

/// 词本快照。已到期的词单列，不与学习中重复计数。
#[derive(Debug, Default, Serialize)]
pub struct VocabularyStats {
    pub backlog_undo: Option<backlog::UndoSummary>,
    pub tag_plans: Vec<TagPlanProgress>,
    pub total: usize,
    pub archived: usize,
    pub mastered: usize,
    pub learning: usize,
    pub due: usize,
    pub weak_queue: WeakSnapshot,
    pub today: ActivityCounts,
    pub last_7: ActivityCounts,
    pub last_30: ActivityCounts,
    pub daily_goal: u32,
    pub current_streak: u32,
    /// 历史最长连续学习天数，不受热力图窗口限制。
    pub best_streak: u32,
    /// 最近 7 个 UTC 日，按日期升序。达标与否由界面按当前目标比较。
    pub recent_reviews: [ReviewDay; 7],
    /// 含今天的 30 个 UTC 日，与 last_30 使用同一组次数。
    pub review_heatmap: [ReviewDay; 30],
    /// 含今天的 30 个 UTC 日，记录新增、首次掌握和复习事件。
    pub activity_trend: [ActivityTrendDay; 30],
    /// 从 UTC 今天起，14 天用于负荷曲线与日历，前 7 天用于周预报。逾期并入今天。
    /// 每个未归档、未掌握的词只计下一次到期。
    pub forecast: [ForecastDay; FORECAST_DAYS],
    pub workload: review_load::Summary,
    pub retention: retention::Snapshot,
    pub dictation: dictation::Report,
    pub tags: BTreeMap<String, TagCounts>,
    pub untagged: TagCounts,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct ReviewDay {
    pub date: String,
    pub reviewed: u32,
}

/// Keep inactive tags visible. Due words are a subset of active words.
#[derive(Debug, Default, Serialize)]
pub struct TagCounts {
    pub active: usize,
    pub due: usize,
    pub mastered: usize,
    pub archived: usize,
    pub reviews: u64,
    pub correct: u64,
}

impl TagCounts {
    fn tally(&mut self, entry: &Entry, now: u64) {
        // Ratings follow the word's current tags, including archived entries.
        self.reviews += u64::from(entry.reviews);
        self.correct += u64::from(entry.reviews.saturating_sub(entry.lapses));
        if entry.archived {
            self.archived += 1;
        } else if entry.mastered() {
            self.mastered += 1;
        } else {
            self.active += 1;
            self.due += usize::from(entry.due <= now);
        }
    }
}

#[derive(Debug, Default, Serialize)]
pub struct ForecastDay {
    pub date: String,
    pub due: usize,
}

#[derive(Debug, Default, Serialize)]
pub struct ActivityCounts {
    pub added: usize,
    pub reviewed: u64,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct ActivityTrendDay {
    pub date: String,
    pub added: usize,
    pub mastered: usize,
    pub reviewed: u64,
}

/// 周报里的来源应用计数
#[derive(Debug, Clone, Serialize)]
pub struct ReportApp {
    pub app: String,
    pub count: u32,
}

/// 周报里的高频词卡片
#[derive(Debug, Clone, Serialize)]
pub struct ReportWord {
    pub word: String,
    pub gloss: String,
    /// 本周遇见次数（含新收的第一次）
    pub encounters: u32,
    /// 本周最近一次遇见的句子与来源
    pub sentence: String,
    pub app: String,
}

/// 「遇见周报」v2 数据（weekly_stats 命令的返回体）
#[derive(Debug, Clone, Serialize, Default)]
pub struct WeeklyReport {
    /// 本周遇见过的不同词条数
    pub week_words: usize,
    /// 本周总遇见次数（含新词收进来的第一次）
    pub encounters: u32,
    /// 本周新收进遇见本的词数
    pub fresh: usize,
    /// 重逢 = 总遇见 - 新词首见
    pub reunions: u32,
    /// 本周主动复习次数（daily_counts 近 7 天）
    pub reviews_week: u32,
    pub current_streak: u32,
    pub best_streak: u32,
    /// 掌握分布：已掌握 / 学习中 / 新遇见
    pub mastered: usize,
    pub learning: usize,
    #[serde(rename = "new")]
    pub new_count: usize,
    /// 本周遇见最多的来源应用 Top 3
    pub top_apps: Vec<ReportApp>,
    /// 本周最常遇见的词 Top 5（带遇见时的句子）
    pub top_words: Vec<ReportWord>,
    /// None means this book was created before review events were recorded.
    pub review_events: Option<Vec<ReviewEvent>>,
    pub daily_goal: u32,
    pub dictation_rounds: Vec<dictation::WeeklyRound>,
}

/// Unix 秒 → UTC `YYYY-MM-DD`（与 timestamp_utc 同源，不引入 chrono）
pub fn day_key(ts: u64) -> String {
    let (y, m, d) = civil_from_days((ts / DAY) as i64);
    format!("{y:04}-{m:02}-{d:02}")
}

/// `YYYY-MM-DD` → 自 1970-01-01 起的天数；格式不对返回 None
fn day_num(k: &str) -> Option<i64> {
    let (y, rest) = k.split_once('-')?;
    let (m, d) = rest.split_once('-')?;
    if d.contains('-') {
        return None;
    }
    let (y, m, d): (i64, u32, u32) = (y.parse().ok()?, m.parse().ok()?, d.parse().ok()?);
    // 只收合理公历日期：磁盘上的 daily_counts 键可以被手写/导入，
    // 畸形值（m=0、d=0、极端年份）会让 days_from_civil 算术溢出
    if !(-10_000..=10_000).contains(&y) || !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    Some(days_from_civil(y, m, d))
}

/// 天数 → UTC `YYYY-MM-DD`（streak 往前翻页用）
fn key_of_day_num(n: i64) -> String {
    let (y, m, d) = civil_from_days(n);
    format!("{y:04}-{m:02}-{d:02}")
}

/// Howard Hinnant：天数（1970-01-01 = 0）→ 公历 (y, m, d)
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let mut y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = (if mp < 10 { mp + 3 } else { mp - 9 }) as u32;
    if m <= 2 {
        y += 1;
    }
    (y, m, d)
}

/// Howard Hinnant：公历 (y, m, d) → 天数
fn days_from_civil(y: i64, m: u32, d: u32) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = (y - era * 400) as u64;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) as u64 + 2) / 5 + d as u64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe as i64 - 719_468
}

#[derive(Debug, Clone, Serialize)]
pub struct Hit {
    pub word: String,
    pub gloss: String,
    pub encounters: u32,
    /// 这次遇见恰好赶在快忘的时候：算作一次自然复习
    pub echoed: bool,
}

/// Consecutive days immediately before the retained 120-day window. Keep
/// only the length and UTC boundary, never the individual expired counts.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
struct StreakPrefix {
    through: i64,
    days: u32,
}

/// lexicon.json 的落盘内容：词条表 + 学习统计（v0.6.4 起），
/// v0.8.5 起顶层带 `schema_version: 1`。
/// 旧文件是纯词条数组 / 裸词条映射 / 无版本信封，
/// 靠下面的 parse_lexicon_bytes 按形态显式识别升级。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
struct LexiconData<T = Entry, Counts = HashMap<String, u32>, Batches = Vec<wordbook::imports::Record>, Sessions = Vec<dictation::Session>, Undo = backlog::Receipt> {
    /// 信封版本：v0.8.5 起恒写 1；磁盘侧版本判定走
    /// storage::detect_schema_version，字段本身读侧不需要读。
    #[allow(dead_code)]
    schema_version: u32,
    entries: Vec<T>,
    daily_goal: u32,
    interval_percent: u8,
    /// UTC `YYYY-MM-DD` -> 当天完成的复习数（只留最近 120 天）
    daily_counts: Counts,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    review_decks: Vec<review_decks::Deck>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    focus_pending: Vec<ReviewMarker>,
    #[serde(skip_serializing_if = "StudyPlans::is_empty")]
    study_plans: StudyPlans,
    #[serde(skip_serializing_if = "Option::is_none")]
    import_batches: Option<Batches>,
    #[serde(skip_serializing_if = "Option::is_none")]
    dictations: Option<Sessions>,
    #[serde(skip_serializing_if = "spelling_race::History::is_empty")]
    spelling_races: spelling_race::History,
    #[serde(skip_serializing_if = "collocations::Scores::is_empty")]
    collocation_scores: collocations::Scores,
    #[serde(skip_serializing_if = "listening::Scores::is_empty")]
    listening_scores: listening::Scores,
    #[serde(skip_serializing_if = "check_ins::Ledger::is_empty")]
    check_ins: check_ins::Ledger,
    #[serde(skip_serializing_if = "Option::is_none")]
    backlog_undo: Option<Undo>,
    #[serde(skip_serializing_if = "Option::is_none")]
    streak_prefix: Option<StreakPrefix>,
    /// 历史最长连续复习天数（高水位线，断了也不降）
    best_streak: u32,
    /// Optional so pre-event-log books can show a data-insufficient notice.
    #[serde(default)]
    review_events: Option<Vec<ReviewEvent>>,
}

impl<T, Counts: Default, Batches, Sessions, Undo> Default for LexiconData<T, Counts, Batches, Sessions, Undo> {
    fn default() -> Self {
        Self {
            schema_version: 0,
            entries: vec![],
            daily_goal: DEFAULT_GOAL,
            interval_percent: 100,
            daily_counts: Counts::default(),
            review_decks: Vec::new(),
            focus_pending: Vec::new(),
            study_plans: StudyPlans::default(),
            import_batches: None,
            dictations: None,
            spelling_races: Default::default(),
            collocation_scores: Default::default(),
            listening_scores: Default::default(),
            check_ins: Default::default(),
            backlog_undo: None,
            streak_prefix: None,
            best_streak: 0,
            review_events: None,
        }
    }
}

/// lexicon.json 的三种历史落盘形态统一解析成 LexiconData：
/// - 信封对象：带 schema_version / entries 数组 / 任一统计键（v0.6.4+，
///   无版本信封与 v1 信封共用此分支，磁盘版本由 storage 判定）
/// - v0.4.1 裸数组：`[Entry, ...]`（serde_json::to_vec(&Vec<Entry>) 的产物）
/// - 更早的裸映射：`{"<word>": Entry, ...}`（map key 兜底补齐缺失的 word）
fn parse_lexicon_bytes(raw: &[u8]) -> Result<LexiconData, serde_json::Error> {
    let v = serde_json::from_slice::<serde_json::Value>(raw)?;
    match &v {
        serde_json::Value::Array(_) => {
            let entries: Vec<Entry> = serde_json::from_value(v)?;
            Ok(LexiconData { entries, ..Default::default() })
        }
        serde_json::Value::Object(m)
            if m.contains_key("schema_version")
                || m.contains_key("daily_goal")
                || m.contains_key("daily_counts")
                || m.contains_key("best_streak")
                || m.get("entries").is_some_and(|e| e.is_array()) =>
        {
            serde_json::from_value(v)
        }
        serde_json::Value::Object(_) => {
            let map: HashMap<String, Entry> = serde_json::from_value(v)?;
            let entries = map
                .into_iter()
                .map(|(k, mut e)| {
                    if e.word.trim().is_empty() {
                        e.word = k;
                    }
                    e
                })
                .collect();
            Ok(LexiconData { entries, ..Default::default() })
        }
        _ => Err(serde::de::Error::custom(
            "lexicon.json 既不是词条数组也不是对象",
        )),
    }
}

#[cfg(test)]
impl Lexicon {
    /// 测试专用：落盘到指定目录的 lexicon.json（与生产路径隔离，persist=true）
    pub(crate) fn for_test(dir: &std::path::Path) -> Self {
        Self::load_at(dir.join("lexicon.json"))
    }

    /// 测试钩子：直接改写词条的 added/due，伪造「快到期 / 老词」等时序
    pub(crate) fn test_reschedule(&mut self, word: &str, added: u64, due: u64) {
        if let Some(e) = self.entries.get_mut(&key(word)) {
            e.added = added;
            e.due = due;
            self.due_cache = None;
            self.review_cache = ReviewCache::Cold;
        }
    }

    /// 测试钩子：按规范化 key 读词条快照（生命周期断言用）
    pub(crate) fn test_entry(&self, word: &str) -> Option<Entry> {
        self.entries.get(&key(word)).cloned()
    }
}

/// One consistent read for the main window. Omitted words mean reuse, [] means clear.
#[derive(Serialize)]
pub struct FocusSnapshot {
    pub revision: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub words: Option<Vec<String>>,
    pub due: usize,
}

#[derive(Clone, Copy)]
struct DueCount {
    observed: u64,
    next: u64,
    count: usize,
}

impl DueCount {
    fn valid_at(&self, t: u64) -> bool {
        self.observed <= t && t < self.next
    }
}

// Only the word distribution travels with the encoded rows. Daily progress
// and streaks must always be evaluated at the time we return the response.
#[derive(Clone, Copy)]
struct ReviewCounts {
    due: DueCount,
    mastered: usize,
    learning: usize,
    new: usize,
}

impl ReviewCounts {
    fn empty(t: u64) -> Self {
        Self {
            due: DueCount {
                observed: t,
                next: u64::MAX,
                count: 0,
            },
            mastered: 0,
            learning: 0,
            new: 0,
        }
    }

    fn tally(&mut self, e: &Entry, adjust: impl Fn(&mut usize)) {
        if e.archived {
            return;
        }
        if e.mastered() {
            adjust(&mut self.mastered);
            return;
        }
        if e.due <= self.due.observed {
            adjust(&mut self.due.count);
        } else {
            // Removing the earliest future card may expire us early, never late.
            self.due.next = self.due.next.min(e.due);
        }
        if e.is_new() {
            adjust(&mut self.new);
        } else {
            adjust(&mut self.learning);
        }
    }
}

// Only encode in-memory entries. Never reuse raw input from disk.
// Over-budget books use ordinary saves until an edit invalidates this decision.
const REVIEW_CACHE_MAX_WORDS: usize = 32_768;
const REVIEW_CACHE_MAX_BYTES: usize = 16 * 1024 * 1024;
// At most 256 blocks per book. A changed length shifts only its own block.
const REVIEW_BLOCK_ROWS: usize = 128;

#[derive(Default)]
enum ReviewCache {
    #[default]
    Cold,
    Oversized,
    Ready(ReviewRows),
}

struct ReviewRows {
    // Concatenation preserves the exact prefix, commas and original map order.
    // Each span is relative to its block, excluding the preceding comma.
    blocks: Vec<Vec<u8>>,
    positions: HashMap<String, usize>,
    spans: Vec<std::ops::Range<usize>>,
    scratch: Vec<u8>,
    bytes: usize,
    counts: ReviewCounts,
}

impl ReviewRows {
    fn write_entry(out: &mut Vec<u8>, entry: &Entry) -> serde_json::Result<()> {
        use serde_json::to_writer as json;

        // The scalar tail scan and escape runs use the same JSON byte classes.
        // Zero copies verbatim, other codes follow a backslash or request serde.
        const FALLBACK: u8 = 1;
        const ESCAPE: [u8; 256] = {
            let mut codes = [0; 256];
            let mut i = 0;
            while i < codes.len() {
                codes[i] = match i as u8 {
                    b'\n' => b'n',
                    b'\r' => b'r',
                    b'\t' => b't',
                    b'"' | b'\\' => i as u8,
                    0..=31 => FALLBACK,
                    _ => 0,
                };
                i += 1;
            }
            codes
        };

        // Little-endian puts the first byte in the lowest bits. A borrow can
        // mark a later byte only after an actual match, so use only the first
        // hit and restart after consuming the escape run.
        fn first_escape(bytes: &[u8]) -> Option<usize> {
            let (chunks, tail) = bytes.as_chunks::<8>();
            for (i, chunk) in chunks.iter().enumerate() {
                let word = u64::from_le_bytes(*chunk);
                let control = word.wrapping_sub(0x2020_2020_2020_2020);
                let quote = (word ^ 0x2222_2222_2222_2222).wrapping_sub(0x0101_0101_0101_0101);
                let backslash = (word ^ 0x5c5c_5c5c_5c5c_5c5c).wrapping_sub(0x0101_0101_0101_0101);
                let hits = (control | quote | backslash) & !word & 0x8080_8080_8080_8080;
                if hits != 0 {
                    return Some(i * 8 + hits.trailing_zeros() as usize / 8);
                }
            }
            tail.iter()
                .position(|&b| ESCAPE[b as usize] != 0)
                .map(|i| chunks.len() * 8 + i)
        }

        fn write_text(out: &mut Vec<u8>, text: &str) -> serde_json::Result<()> {
            let start = out.len();
            out.push(b'"');
            let mut bytes = text.as_bytes();
            while let Some(i) = first_escape(bytes) {
                out.extend_from_slice(&bytes[..i]);
                bytes = &bytes[i..];
                // Consume adjacent escapes together, including CRLF.
                while let Some((&byte, tail)) = bytes.split_first() {
                    let escaped = match ESCAPE[byte as usize] {
                        0 => break,
                        FALLBACK => {
                            // Retry just this field, keeping previous rows and list items.
                            out.truncate(start);
                            return json(out, text);
                        }
                        code => code,
                    };
                    out.push(b'\\');
                    out.push(escaped);
                    bytes = tail;
                }
            }
            out.extend_from_slice(bytes);
            out.push(b'"');
            Ok(())
        }

        fn write_uint<T: Copy + Into<u64>>(out: &mut Vec<u8>, n: &T) -> serde_json::Result<()> {
            let n = (*n).into();
            if n < 10 {
                out.push(b'0' + n as u8);
            } else if n < 100 {
                let n = n as u8;
                out.extend([b'0' + n / 10, b'0' + n % 10]);
            } else {
                return json(out, &n);
            }
            Ok(())
        }

        // Default ease and whole-day intervals are common, especially on
        // imported cards. Match bits so -0.0 keeps its sign via serde_json.
        fn write_schedule(out: &mut Vec<u8>, value: &f32) -> serde_json::Result<()> {
            if *value == 2.5 {
                out.extend(*b"2.5");
            } else {
                let days = *value as u16;
                if *value > INTERVAL_CAP || (days as f32).to_bits() != value.to_bits() {
                    return json(out, value);
                }
                write_uint(out, &days)?;
                out.extend(*b".0");
            }
            Ok(())
        }

        // Keep literal lengths visible to Vec::extend even with opt-level = "s".
        // The conversion from concat! strings to byte arrays happens at compile time.
        macro_rules! literal {
            ($text:expr) => {
                const {
                    let mut bytes = [0; $text.len()];
                    bytes.copy_from_slice($text.as_bytes());
                    bytes
                }
            };
        }

        macro_rules! field {
            ($out:ident, $prefix:expr, $value:ident, write_uint) => {
                if *$value == 0 {
                    $out.extend(literal!(concat!($prefix, "0")));
                } else {
                    $out.extend(literal!($prefix));
                    write_uint(&mut *$out, $value)?;
                }
            };
            ($out:ident, $prefix:expr, $value:ident, write_bool) => {
                if *$value {
                    $out.extend(literal!(concat!($prefix, "true")));
                } else {
                    $out.extend(literal!(concat!($prefix, "false")));
                }
            };
            ($out:ident, $prefix:expr, $value:ident, $write:ident) => {
                $out.extend(literal!($prefix));
                $write(&mut *$out, $value)?;
            };
        }

        // Exhaustive for both records so new fields cannot silently disappear.
        macro_rules! fields {
            ($out:ident, $value:ident, $ty:ident {
                $first:ident: $head:ident, $($field:ident: $write:ident),+ $(,)?
            }) => {{
                let $ty { $first, $($field),+ } = $value;
                $out.extend(literal!(concat!("{\"", stringify!($first), "\":")));
                $head(&mut *$out, $first)?;
                $(
                    field!($out, concat!(",\"", stringify!($field), "\":"), $field, $write);
                )+
                $out.push(b'}');
            }};
        }

        fn write_list<T>(
            out: &mut Vec<u8>,
            items: &[T],
            item_json: impl Fn(&mut Vec<u8>, &T) -> serde_json::Result<()>,
        ) -> serde_json::Result<()> {
            out.push(b'[');
            for (i, item) in items.iter().enumerate() {
                if i != 0 {
                    out.push(b',');
                }
                item_json(out, item)?;
            }
            out.push(b']');
            Ok(())
        }

        fn write_tags(out: &mut Vec<u8>, items: &[String]) -> serde_json::Result<()> {
            write_list(out, items, |out, item| write_text(out, item))
        }

        fn write_sightings(out: &mut Vec<u8>, items: &[Sighting]) -> serde_json::Result<()> {
            write_list(out, items, |out, item| {
                fields!(
                    out,
                    item,
                    Sighting {
                        sentence: write_text,
                        app: write_text,
                        ts: write_uint,
                    }
                );
                Ok(())
            })
        }

        fields!(
            out,
            entry,
            Entry {
                word: write_text,
                gloss: write_text,
                definition: write_text,
                encounters: write_uint,
                added: write_uint,
                last_seen: write_uint,
                sightings: write_sightings,
                mastered_at: write_uint,
                stage: write_uint,
                due: write_uint,
                reviews: write_uint,
                echoes: write_uint,
                note: write_text,
                tags: write_tags,
                starred: write_bool,
                archived: write_bool,
                ease: write_schedule,
                interval_days: write_schedule,
                lapses: write_uint,
                last_forgot: write_uint,
                correct_streak: write_uint,
                miss_streak: write_uint,
                dictation_drill: write_bool,
                reading_quiz: write_bool,
                last_grade: write_text,
                last_reviewed: write_uint,
                interval_setbacks: write_uint,
                leech_suspended: write_bool,
            }
        );
        Ok(())
    }

    fn build(
        entries: &HashMap<String, Entry>,
        prefix: &[u8],
        budget: usize,
    ) -> serde_json::Result<ReviewCache> {
        if entries.len() > REVIEW_CACHE_MAX_WORDS {
            return Ok(ReviewCache::Oversized);
        }
        let mut positions = HashMap::with_capacity(entries.len());
        let mut spans = Vec::with_capacity(entries.len());
        let mut blocks = Vec::with_capacity(entries.len().div_ceil(REVIEW_BLOCK_ROWS));
        let block = |remaining: usize| {
            Vec::with_capacity((remaining.min(REVIEW_BLOCK_ROWS) * 640).min(budget))
        };
        let mut json = block(entries.len());
        json.extend_from_slice(prefix);
        let mut bytes = 0;
        let mut counts = ReviewCounts::empty(now());
        let mut checked_sightings = false;
        for (i, (k, e)) in entries.iter().enumerate() {
            if i != 0 {
                if i % REVIEW_BLOCK_ROWS == 0 {
                    blocks.push(json);
                    json = block(entries.len() - i);
                }
                json.push(b',');
            }
            let start = json.len();
            Self::write_entry(&mut json, e)?;
            let span = start..json.len();
            bytes += k.len() + span.len();
            if bytes > budget {
                return Ok(ReviewCache::Oversized);
            }
            // Check both record layouts against derive, even when the first
            // row has no sightings. A mismatch falls back to a full snapshot.
            if i == 0 || (!checked_sightings && !e.sightings.is_empty()) {
                if json[span.clone()] != serde_json::to_vec(e)? {
                    return Ok(ReviewCache::Cold);
                }
                checked_sightings = !e.sightings.is_empty();
            }
            positions.insert(k.clone(), i);
            spans.push(span);
            counts.tally(e, |n| *n += 1);
        }
        blocks.push(json);
        let mut rows = Self {
            blocks,
            positions,
            spans,
            scratch: Vec::new(),
            bytes,
            counts,
        };
        rows.trim_spare(budget);
        Ok(ReviewCache::Ready(rows))
    }

    // Keep room for ordinary schedule growth without retaining more than the
    // book's remaining budget. No reallocation for blocks already below the cap.
    fn trim_spare(&mut self, budget: usize) {
        let remaining = budget - self.bytes;
        self.scratch.clear();
        self.scratch.shrink_to(remaining.min(4096));
        let spare = remaining.saturating_sub(self.scratch.capacity()) / self.blocks.len();
        for json in &mut self.blocks {
            json.shrink_to(json.len().saturating_add(spare));
        }
    }

    fn refresh(
        &mut self,
        k: &str,
        entries: &HashMap<String, Entry>,
        budget: usize,
    ) -> serde_json::Result<bool> {
        let (Some(&i), Some(entry)) = (self.positions.get(k), entries.get(k)) else {
            return Ok(false);
        };
        self.scratch.clear();
        Self::write_entry(&mut self.scratch, entry)?;
        let span = self.spans[i].clone();
        let (old, new) = (span.len(), self.scratch.len());
        let bytes = self.bytes - old + new;
        if bytes > budget {
            return Ok(false);
        }
        let block = i / REVIEW_BLOCK_ROWS;
        let json = &mut self.blocks[block];
        if new == old {
            json[span].copy_from_slice(&self.scratch);
        } else {
            json.splice(span, self.scratch.iter().copied());
            self.bytes = bytes;
            self.spans[i].end = self.spans[i].start + new;
            let end = ((block + 1) * REVIEW_BLOCK_ROWS).min(self.spans.len());
            for next in &mut self.spans[i + 1..end] {
                next.start = next.start - old + new;
                next.end = next.end - old + new;
            }
        }
        self.trim_spare(budget);
        Ok(true)
    }
}

// Once record_review_at prunes the history, further ratings on the same UTC
// day change only today's count. Loading a book always starts without this hint.
struct RatedDay {
    utc_day: u64,
    key: String,
    streak: u32,
}

#[derive(Clone)]
enum DailyUndo {
    Increment { ts: u64, previous: u32 },
    History(HashMap<String, u32>, u32, Option<StreakPrefix>, check_ins::GoalDays),
}

// Keep only the fields owned by a rating. A later note, sighting or goal edit
// must survive undo, while a changed schedule must never be overwritten.
#[derive(Debug, PartialEq, Serialize)]
struct RatingState {
    reviews: u32,
    ease: f32,
    interval_days: f32,
    due: u64,
    stage: u8,
    lapses: u32,
    interval_setbacks: u32,
    last_forgot: u64,
    correct_streak: u8,
    miss_streak: u32,
    dictation_drill: bool,
    reading_quiz: bool,
    last_grade: String,
    last_reviewed: u64,
    mastered_at: u64,
}

impl RatingState {
    fn capture(e: &Entry) -> Self {
        Self {
            reviews: e.reviews, ease: e.ease, interval_days: e.interval_days,
            due: e.due, stage: e.stage, lapses: e.lapses, last_forgot: e.last_forgot,
            interval_setbacks: e.interval_setbacks,
            correct_streak: e.correct_streak, last_grade: e.last_grade.clone(),
            last_reviewed: e.last_reviewed,
            miss_streak: e.miss_streak,
            dictation_drill: e.dictation_drill,
            reading_quiz: e.reading_quiz,
            mastered_at: e.mastered_at,
        }
    }

    fn restore(&self, e: &mut Entry) {
        e.reviews = self.reviews;
        e.ease = self.ease;
        e.interval_days = self.interval_days;
        e.due = self.due;
        e.stage = self.stage;
        e.lapses = self.lapses;
        e.interval_setbacks = self.interval_setbacks;
        e.last_forgot = self.last_forgot;
        e.correct_streak = self.correct_streak;
        e.miss_streak = self.miss_streak;
        e.dictation_drill = self.dictation_drill;
        e.reading_quiz = self.reading_quiz;
        e.last_grade.clone_from(&self.last_grade);
        e.last_reviewed = self.last_reviewed;
        e.mastered_at = self.mastered_at;
    }
}

struct GradeUndo {
    key: String,
    before: RatingState,
    after: RatingState,
    day: DailyUndo,
    plan_day: PlanDay,
    had_event_log: bool,
    dictations_before: Option<Vec<dictation::Session>>,
}

pub struct Lexicon {
    entries: HashMap<String, Entry>,
    backlog_preview: Option<backlog::Pending>,
    backlog_undo: Option<backlog::Receipt>,
    import_batches: Vec<wordbook::imports::Record>,
    dictations: Vec<dictation::Session>,
    spelling_races: spelling_race::History,
    race_run: Option<spelling_race::Run>,
    collocation_scores: collocations::Scores,
    collocation_run: Option<collocations::Run>,
    listening_scores: listening::Scores,
    listening_run: Option<listening::Run>,
    check_ins: check_ins::Ledger,
    grade_revision: u64,
    last_grade: Option<GradeUndo>,
    study_plans: StudyPlans,
    // Only the running app and its WebView share these. Never persisted.
    word_revision: u64,
    due_cache: Option<DueCount>,
    review_cache: ReviewCache,
    rated_day: Option<RatedDay>,
    /// 多词短语首词 → 以它开头的词条 key 列表（长词在前）。
    /// 纯内存索引：load/add/remove/import 时同步，scan 的 O(1) 入口，不落盘。
    phrase_index: HashMap<String, Vec<String>>,
    path: PathBuf,
    persist: bool,
    /// 有未落盘的变更（scan 命中走节流写盘，退出/隐藏时必须兜底）
    dirty: bool,
    /// 上次真正写盘的时刻；None 表示启动后还没写过
    last_flushed: Option<Instant>,
    /// 每日复习目标（5..=100）
    daily_goal: u32,
    interval_percent: u8,
    /// UTC `YYYY-MM-DD` -> 当天完成的复习数
    daily_counts: HashMap<String, u32>,
    review_decks: Vec<review_decks::Deck>,
    focus_pending: Vec<ReviewMarker>,
    /// Exact rating times are retained so a report can use local calendar days.
    review_events: Option<Vec<ReviewEvent>>,
    streak_prefix: Option<StreakPrefix>,
    /// 历史最长连续复习天数
    best_streak: u32,
}

impl Default for Lexicon {
    fn default() -> Self {
        Self {
            entries: HashMap::new(),
            backlog_preview: None,
            backlog_undo: None,
            import_batches: Vec::new(),
            dictations: Vec::new(),
            spelling_races: Default::default(),
            race_run: None,
            collocation_scores: Default::default(),
            collocation_run: None,
            listening_scores: Default::default(),
            listening_run: None,
            check_ins: Default::default(),
            grade_revision: 0,
            last_grade: None,
            study_plans: StudyPlans::default(),
            word_revision: 0,
            due_cache: None,
            review_cache: ReviewCache::Cold,
            rated_day: None,
            phrase_index: HashMap::new(),
            path: PathBuf::new(),
            persist: false,
            dirty: false,
            last_flushed: None,
            daily_goal: DEFAULT_GOAL,
            interval_percent: 100,
            daily_counts: HashMap::new(),
            review_decks: Vec::new(),
            focus_pending: Vec::new(),
            review_events: Some(Vec::new()),
            streak_prefix: None,
            best_streak: 0,
        }
    }
}

pub fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn path() -> PathBuf {
    let base = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("."));
    base.join("Library/Application Support/Glance/lexicon.json")
}

#[derive(Serialize)]
pub struct TagReport {
    changed: usize,
    // Include unchanged words too so delayed replies can be superseded safely.
    tags: HashMap<String, Vec<String>>,
}

pub fn key(word: &str) -> String {
    word.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

/// 简易词形还原：jumps/jumped/jumping → jump，studies → study，running → run
fn candidates(t: &str) -> Vec<String> {
    let mut v = vec![t.to_string()];
    let strip = |s: &str| t.strip_suffix(s).filter(|r| r.len() >= 3).map(str::to_string);
    for s in ["s", "es", "ed", "d", "ing", "ly", "er", "est", "'s"] {
        if let Some(r) = strip(s) {
            v.push(r);
        }
    }
    for s in ["ies", "ied", "ier", "iest", "ily"] {
        if let Some(r) = strip(s) {
            v.push(format!("{r}y"));
        }
    }
    for s in ["ing", "ed", "er", "est"] {
        if let Some(r) = strip(s) {
            v.push(format!("{r}e"));
            // 双写尾字母还原（runn→run）：按字符比较+截取，
            // 词干以多字节字符结尾时绝不能按字节切
            let mut cs = r.chars();
            if let Some(last) = cs.next_back() {
                if cs.clone().next_back() == Some(last) {
                    v.push(cs.collect());
                }
            }
        }
    }
    v
}

fn words(text: &str) -> impl Iterator<Item = &str> {
    text.split(|c: char| !(c.is_ascii_alphabetic() || c == '\''))
        .map(|w| w.trim_matches('\''))
        .filter(|w| w.len() >= 2)
}

fn sentence_with(text: &str, surface: &str) -> String {
    let needle = surface.to_lowercase();
    let s = text
        .split_inclusive(['.', '!', '?', '\n'])
        .find(|s| s.to_lowercase().contains(&needle))
        .unwrap_or(text)
        .trim();
    truncate(s, 220)
}

fn truncate(s: &str, n: usize) -> String {
    if s.chars().count() <= n {
        s.to_string()
    } else {
        format!("{}…", s.chars().take(n).collect::<String>())
    }
}

/// 从词典输出里提炼一句话释义：优先「语境」行，否则第一条词性释义
pub fn extract_gloss(def: &str) -> String {
    for line in def.lines().map(str::trim).filter(|l| !l.is_empty()).skip(1) {
        let l = line
            .trim_start_matches(['【', '['])
            .trim_start_matches("语境")
            .trim_start_matches(['】', ']', '：', ':', ' ']);
        if l.is_empty() {
            continue;
        }
        if let Some(idx) = l.find(". ") {
            if idx <= 6 && l[..idx].chars().all(|c| c.is_ascii_alphabetic() || c == '/') {
                return truncate(l[idx + 2..].trim(), 30);
            }
        }
        return truncate(l, 30);
    }
    String::new()
}

impl Lexicon {
    pub fn load() -> Self {
        Self::load_at(path())
    }

    fn load_at(p: PathBuf) -> Self {
        // 损坏文件改名留档后从空遇见本重新开始；
        // v0（裸数组 / 裸映射 / 无版本信封）自动升级并立刻重写成 v1 信封
        let (mut data, disk_version) =
            crate::storage::load_versioned_json_or_backup(&p, parse_lexicon_bytes);
        // A new book has a complete (empty) log. Keep missing history in older books unknown.
        if disk_version.is_none() {
            data.review_events = Some(Vec::new());
        }
        for e in &mut data.entries {
            e.migrate_schedule();
        }
        let entries = data.entries.into_iter().map(|e| (key(&e.word), e)).collect();
        let mut lex = Self {
            entries,
            grade_revision: 0,
            last_grade: None,
            study_plans: data.study_plans,
            import_batches: data.import_batches.unwrap_or_default(),
            dictations: data.dictations.unwrap_or_default(),
            spelling_races: data.spelling_races,
            race_run: None,
            collocation_scores: data.collocation_scores,
            collocation_run: None,
            listening_scores: data.listening_scores,
            listening_run: None,
            check_ins: data.check_ins,
            backlog_preview: None,
            backlog_undo: data.backlog_undo,
            word_revision: 0,
            due_cache: None,
            review_cache: ReviewCache::Cold,
            rated_day: None,
            phrase_index: HashMap::new(),
            path: p,
            persist: true,
            dirty: false,
            last_flushed: None,
            daily_goal: if data.daily_goal == 0 { DEFAULT_GOAL } else { data.daily_goal.clamp(GOAL_MIN, GOAL_MAX) },
            interval_percent: calibration::validated_percent(data.interval_percent),
            daily_counts: data.daily_counts,
            review_decks: data.review_decks,
            focus_pending: data.focus_pending,
            review_events: data.review_events,
            streak_prefix: data.streak_prefix,
            best_streak: data.best_streak,
        };
        lex.rebuild_index();
        // v0 → v1：迁移一次到位，磁盘立即变为带 schema_version 的信封；
        // 未来版本（v > 1）只尽力读取，绝不主动回写降级
        if disk_version.is_some_and(|v| v < crate::storage::CURRENT_SCHEMA_VERSION) {
            lex.save();
        }
        lex
    }

    /// 词条 key 是「多词短语」时返回它的规范化首词（索引键）；单词返回 None
    fn phrase_first_word(k: &str) -> Option<&str> {
        k.find(' ').map(|i| &k[..i])
    }

    fn invalidate_word_caches(&mut self) {
        // Includes replacement with the same number of words and wordbook imports.
        self.word_revision += 1;
        self.due_cache = None;
        self.review_cache = ReviewCache::Cold;
    }

    fn phrase_order(a: &str, b: &str) -> std::cmp::Ordering {
        b.len().cmp(&a.len()).then_with(|| a.cmp(b))
    }

    fn sort_phrases(bucket: &mut [String]) {
        bucket.sort_by(|a, b| Self::phrase_order(a, b));
    }

    /// 由词条表重建短语索引：多词词条按首词分桶，桶内长词在前（贪心先长后短）
    fn rebuild_index(&mut self) {
        // Like index_remove, keep the receipt for a surviving card. undo_grade
        // still verifies its revision and complete post-rating schedule.
        if self.last_grade.as_ref().is_some_and(|undo| !self.entries.contains_key(&undo.key)) {
            self.last_grade = None;
        }
        self.invalidate_word_caches();
        let mut idx: HashMap<String, Vec<String>> = HashMap::new();
        for k in self.entries.keys() {
            if let Some(first) = Self::phrase_first_word(k) {
                idx.entry(first.to_string()).or_default().push(k.clone());
            }
        }
        for bucket in idx.values_mut() {
            Self::sort_phrases(bucket);
        }
        self.phrase_index = idx;
    }

    // The old prefix is sorted. New phrases often fall entirely before or
    // after it, so move whole ranges without comparing every existing key.
    fn merge_import(bucket: &mut [String], old: usize) {
        let (existing, added) = bucket.split_at_mut(old);
        Self::sort_phrases(added);
        let Some(last) = existing.last() else { return };
        let end = added.partition_point(|s| Self::phrase_order(s, last).is_lt());
        if end == 0 {
            return;
        }
        // added[0] precedes last, so start is inside the old prefix.
        let start = existing.partition_point(|s| Self::phrase_order(s, &added[0]).is_lt());
        if Self::phrase_order(&added[end - 1], &existing[start]).is_lt() {
            bucket[start..old + end].rotate_right(end);
            return;
        }

        // Leave the tail in place and merge backwards into the vacated slots.
        // Only the overlapping additions need temporary storage.
        let pending: Vec<_> = added[..end].iter_mut().map(std::mem::take).collect();
        let mut left = old;
        let mut out = old + end;
        for word in pending.into_iter().rev() {
            // [left, out) is empty. When old phrases outnumber the pending
            // ones, one comparison can move a whole sorted block past word.
            // Skip this probe on densely interleaved runs.
            const BLOCK: usize = 8;
            while left - start > out - left
                && left - start >= BLOCK
                && Self::phrase_order(&word, &bucket[left - BLOCK]).is_lt()
            {
                let (prefix, gap) = bucket[..out].split_at_mut(left);
                if let (Some(src), Some(dst)) = (
                    prefix.last_chunk_mut::<BLOCK>(),
                    gap.last_chunk_mut::<BLOCK>(),
                ) {
                    std::mem::swap(src, dst);
                } else {
                    // Fewer than BLOCK holes remain. The last block must move,
                    // so search only before it and shift the entire run once.
                    let pos = start
                        + bucket[start..left - BLOCK]
                            .partition_point(|s| Self::phrase_order(s, &word).is_lt());
                    bucket[pos..out].rotate_right(out - left);
                    out -= left - pos;
                    left = pos;
                    break;
                }
                left -= BLOCK;
                out -= BLOCK;
            }
            while left > start && Self::phrase_order(&word, &bucket[left - 1]).is_lt() {
                left -= 1;
                out -= 1;
                bucket.swap(left, out);
            }
            out -= 1;
            bucket[out] = word;
        }
    }

    /// Only for a committed batch of distinct, normalized, new words.
    fn index_import(&mut self, mut additions: &[Entry]) {
        // Bound the cost of shifting a sorted bucket, even for reverse-order input.
        const INSERT_LIMIT: usize = 32;
        self.invalidate_word_caches();
        let mut deferred = HashMap::new();
        while let Some((entry, tail)) = additions.split_first() {
            let Some(first) = Self::phrase_first_word(&entry.word) else {
                additions = tail;
                continue;
            };
            // Include the space so "go" never absorbs "good". Consecutive
            // phrases share one lookup and one reservation for the entire run.
            let prefix = &entry.word[..=first.len()];
            let count = 1 + tail
                .iter()
                .take_while(|e| e.word.starts_with(prefix))
                .count();
            let (run, rest) = additions.split_at(count);
            additions = rest;
            let bucket = match self.phrase_index.get_mut(first) {
                Some(bucket) => bucket,
                None => self.phrase_index.entry(first.to_owned()).or_default(),
            };
            let old = bucket.len();
            if count == 1 && old < INSERT_LIMIT {
                let pos = bucket.partition_point(|s| Self::phrase_order(s, &entry.word).is_lt());
                bucket.insert(pos, entry.word.clone());
                continue;
            }
            bucket.extend(run.iter().map(|e| e.word.clone()));
            if old == 0 || bucket.len() < INSERT_LIMIT {
                Self::sort_phrases(bucket);
            } else {
                // Single words need no index entry. Keep appending to the
                // same large bucket until another first word is encountered.
                while let Some((next, rest)) = additions.split_first() {
                    if next.word.starts_with(prefix) {
                        bucket.push(next.word.clone());
                    } else if next.word.contains(' ') {
                        break;
                    }
                    additions = rest;
                }
                // Only remember the original sorted prefix, even if this
                // bucket recurs. It cannot re-enter binary insertion.
                deferred.entry(first).or_insert(old);
            }
        }
        for (first, old) in deferred {
            if let Some(bucket) = self.phrase_index.get_mut(first) {
                Self::merge_import(bucket, old);
            }
        }
    }

    /// 增量索引：词条新增时同步（单词不占索引）
    fn index_add(&mut self, k: &str) {
        self.word_revision += 1;
        if let Some(first) = Self::phrase_first_word(k) {
            let bucket = self.phrase_index.entry(first.to_string()).or_default();
            if !bucket.iter().any(|p| p == k) {
                bucket.push(k.to_string());
                Self::sort_phrases(bucket);
            }
        }
    }

    /// 增量索引：词条删除时同步（桶空即删）
    fn index_remove(&mut self, k: &str) {
        if self.last_grade.as_ref().is_some_and(|undo| undo.key == k) {
            self.last_grade = None;
        }
        self.word_revision += 1;
        if let Some(first) = Self::phrase_first_word(k) {
            if let Some(bucket) = self.phrase_index.get_mut(first) {
                bucket.retain(|p| p != k);
                if bucket.is_empty() {
                    self.phrase_index.remove(first);
                }
            }
        }
    }

    fn save(&self) {
        let _ = self.save_with(&[]);
    }

    // Include pending additions in the same atomic write, before publishing them in memory.
    fn save_with(&self, additions: &[Entry]) -> std::io::Result<()> {
        if !self.persist {
            return Ok(());
        }
        let data = self.snapshot(self.entries.values().chain(additions).collect());
        let json = serde_json::to_vec(&data)?;
        crate::storage::atomic_write(&self.path, &json, true)
    }

    fn snapshot<T>(&self, entries: Vec<T>) -> LexiconData<T, &HashMap<String, u32>, &[wordbook::imports::Record], &[dictation::Session], &backlog::Receipt> {
        LexiconData {
            schema_version: crate::storage::CURRENT_SCHEMA_VERSION,
            entries,
            daily_goal: self.daily_goal,
            interval_percent: self.interval_percent,
            daily_counts: &self.daily_counts,
            review_decks: self.review_decks.clone(),
            focus_pending: self.pending_focus_words(),
            study_plans: self.study_plans.clone(),
            import_batches: (!self.import_batches.is_empty()).then_some(&self.import_batches),
            dictations: (!self.dictations.is_empty()).then_some(&self.dictations),
            spelling_races: self.spelling_races.clone(),
            collocation_scores: self.collocation_scores.clone(),
            listening_scores: self.listening_scores.clone(),
            check_ins: self.check_ins.clone(),
            backlog_undo: self.backlog_undo.as_ref(),
            streak_prefix: self.streak_prefix,
            best_streak: self.best_streak,
            review_events: self.review_events.clone(),
        }
    }

    fn mark_dirty(&mut self) {
        self.due_cache = None;
        self.review_cache = ReviewCache::Cold;
        self.dirty = true;
    }

    /// 距上次写盘 ≥ FLUSH_INTERVAL 才真正落盘；没到就只留脏标记。
    /// 返回是否真的写了盘（后台周期检查和 scan 节流都走这里）。
    pub fn flush_if_due(&mut self) -> bool {
        if !self.dirty {
            return false;
        }
        if self.last_flushed.is_some_and(|t| t.elapsed() < FLUSH_INTERVAL) {
            return false;
        }
        self.save();
        self.dirty = false;
        self.last_flushed = Some(Instant::now());
        true
    }

    /// 有脏数据就立刻写盘并清标记：用户编辑、隐藏窗口、字幕镜停止、
    /// 托盘退出与应用退出时调用，保证任何一次遇见都不会因节流丢掉。
    pub fn flush_now(&mut self) {
        if self.dirty {
            self.save();
            self.dirty = false;
        }
        self.last_flushed = Some(Instant::now());
    }

    /// 数据文件路径（导入备份前给现有数据留档用）
    pub fn file_path(&self) -> PathBuf {
        self.path.clone()
    }

    fn ordered_entries(&self) -> Vec<&Entry> {
        // 只移动引用，排好序再复制词条及其释义、标签和例句。
        let mut v: Vec<_> = self.entries.values().collect();
        v.sort_by_key(|e| std::cmp::Reverse(e.last_seen));
        v
    }

    pub fn list(&self) -> Vec<Entry> {
        self.ordered_entries().into_iter().cloned().collect()
    }

    // Publish cache invalidations only after the atomic write. On error the
    // caller restores the affected entries, preserving any pending encounters.
    fn persist_edits(&mut self) -> std::io::Result<()> {
        self.save_with(&[])?;
        self.due_cache = None;
        self.review_cache = ReviewCache::Cold;
        self.dirty = false;
        self.last_flushed = Some(Instant::now());
        Ok(())
    }

    pub fn remove(&mut self, word: &str) -> std::io::Result<()> {
        let k = key(word);
        if let Some(entry) = self.entries.remove(&k) {
            if let Err(err) = self.persist_edits() {
                self.entries.insert(k, entry);
                return Err(err);
            }
            self.index_remove(&k);
        }
        Ok(())
    }

    /// 查词后收进遇见本。返回 (词, 遇见次数, 是否新词)
    pub fn add(&mut self, word: &str, definition: &str, context: Option<&str>, app: &str) -> Option<(String, u32, bool)> {
        let k = key(word);
        if k.is_empty() || !crate::textproc::looks_like_term(&k) || definition.trim().is_empty() {
            return None;
        }
        let t = now();
        let gloss = extract_gloss(definition);
        let is_new = !self.entries.contains_key(&k);
        let e = self.entries.entry(k.clone()).or_insert_with(|| Entry {
            word: k.clone(),
            encounters: 1,
            added: t,
            due: t + interval(0),
            ease: DEFAULT_EASE,
            ..Default::default()
        });
        e.definition = definition.trim().to_string();
        if !gloss.is_empty() {
            e.gloss = gloss;
        }
        e.last_seen = t;
        if let Some(c) = context.map(str::trim).filter(|c| !c.is_empty() && key(c) != k) {
            push_sighting(e, truncate(c, 220), app, t);
        }
        let out = (e.word.clone(), e.encounters, is_new);
        if is_new {
            self.index_add(&k);
        }
        self.mark_dirty();
        self.flush_now();
        Some(out)
    }

    /// 手动收词（v0.7.3）：结果页「收词」按钮——划词选中的短语或短原文直接进遇见本。
    /// 校验：词剥掉控制字符与首尾空白后非空、≤80 字符；已存在的词条更新释义并记一条遇见。
    /// 返回更新后的词条。
    pub fn add_manual(&mut self, word: &str, gloss: &str, sentence: &str, app: &str) -> Result<Entry, String> {
        let w: String = word.chars().filter(|c| !c.is_control()).collect();
        let w = w.trim();
        if w.is_empty() {
            return Err("要收的词不能为空".to_string());
        }
        if w.chars().count() > 80 {
            return Err("要收的词不能超过 80 个字符".to_string());
        }
        let k = key(w);
        if k.is_empty() {
            return Err("要收的词不能为空".to_string());
        }
        let t = now();
        let is_new = !self.entries.contains_key(&k);
        let e = self.entries.entry(k.clone()).or_insert_with(|| Entry {
            word: k.clone(),
            added: t,
            due: t + interval(0),
            ease: DEFAULT_EASE,
            ..Default::default()
        });
        e.encounters += 1;
        e.last_seen = t;
        // 释义剥掉控制字符再裁剪；词条还没有完整释义时顺手补一条
        let g: String = gloss.chars().filter(|c| !c.is_control() || matches!(c, '\n' | '\t')).collect();
        let g = g.trim();
        if !g.is_empty() {
            e.gloss = truncate(g, 60);
            if e.definition.trim().is_empty() {
                e.definition = truncate(g, 500);
            }
        }
        let s = sentence.trim();
        if !s.is_empty() && key(s) != k {
            push_sighting(e, truncate(s, 220), app, t);
        }
        let out = e.clone();
        if is_new {
            self.index_add(&k);
        }
        self.mark_dirty();
        self.flush_now();
        Ok(out)
    }

    /// 在一段屏幕文字里找「老朋友」，每个词每次扫描最多 +1
    pub fn scan(&mut self, text: &str, app: &str) -> Vec<Hit> {
        if self.entries.is_empty() {
            return vec![];
        }
        let mut found: HashMap<String, String> = HashMap::new(); // key -> 原文中的写法
        for w in words(text) {
            let lw = w.to_lowercase();
            for c in candidates(&lw) {
                if self.entries.contains_key(&c) {
                    found.entry(c).or_insert_with(|| w.to_string());
                    break;
                }
            }
        }
        // 多词短语（如 take off）：首词索引命中才逐词比对——
        // 扫描成本只跟文本词数走，与遇见本总量无关
        if !self.phrase_index.is_empty() {
            let tokens: Vec<String> = text
                .replace(|c: char| !c.is_ascii_alphabetic() && c != '\'', " ")
                .split_whitespace()
                .map(str::to_lowercase)
                .collect();
            for (i, first) in tokens.iter().enumerate() {
                let Some(bucket) = self.phrase_index.get(first.as_str()) else {
                    continue;
                };
                for p in bucket {
                    let n = p.matches(' ').count() + 1;
                    if i + n <= tokens.len()
                        && p.split(' ').zip(tokens[i..].iter()).all(|(pw, tw)| pw == tw)
                    {
                        found.entry(p.clone()).or_insert_with(|| p.clone());
                    }
                }
            }
        }
        if found.is_empty() {
            return vec![];
        }
        let t = now();
        let mut hits = vec![];
        for (k, surface) in found {
            if let Some(e) = self.entries.get_mut(&k) {
                e.encounters += 1;
                e.last_seen = t;
                // 「真实遇见 = 自动复习」：快到期（或已过期）时在屏幕上又碰到它，等于复习了一次
                let echoed = !e.leech_suspended && !e.mastered() && t >= e.added + 3600 && e.due <= t + DAY / 2;
                if echoed {
                    e.stage += 1;
                    e.echoes += 1;
                    e.due = t + interval(e.stage);
                    // 同步 SM-2 间隔，免得下次手动复习从 0 重排
                    e.interval_days = effective_interval(e);
                    if e.mastered_at == 0 && e.mastered() {
                        e.mastered_at = t;
                    }
                }
                let s = sentence_with(text, &surface);
                if key(&s) != k {
                    push_sighting(e, s, app, t);
                }
                hits.push(Hit { word: e.word.clone(), gloss: e.gloss.clone(), encounters: e.encounters, echoed });
            }
        }
        hits.sort_by_key(|h| std::cmp::Reverse(h.encounters));
        // 高频路径：只记脏标记，到节流间隔才真正写盘
        self.mark_dirty();
        self.flush_if_due();
        hits
    }

    /// 到期待回响的词（最早到期的在前）；已归档的词不参与回响
    pub fn due(&self, limit: usize) -> Vec<Entry> {
        self.due_entries_at(limit, now()).into_iter().cloned().collect()
    }

    fn due_entries_at(&self, limit: usize, mut latest: u64) -> Vec<&Entry> {
        if limit == 0 {
            return Vec::new();
        }
        // 堆顶是入选词中最晚到期的一项。序号保留旧稳定排序的同秒顺序。
        let mut queue = BinaryHeap::with_capacity(limit.min(self.entries.len()));
        for (i, (k, e)) in self.entries.iter().enumerate() {
            if !e.is_due_at(latest) {
                continue;
            }
            if queue.len() < limit {
                queue.push((e.due, i, k));
                if queue.len() < limit {
                    continue;
                }
            } else if let Some(mut last) = queue.peek_mut() {
                *last = (e.due, i, k);
            }
            // 队列已满，后来的同秒词条不能挤掉已入选者。
            if let Some(&(due, _, _)) = queue.peek() {
                if due == 0 {
                    break;
                }
                latest = due - 1;
            }
        }
        queue
            .into_sorted_vec()
            .into_iter()
            .map(|(_, _, k)| &self.entries[k])
            .collect()
    }

    /// One lock and one timestamp for the cards, button labels and daily progress.
    pub fn review_round(&self) -> ReviewRound {
        let t = now();
        if !self.study_plans.limits.is_empty() {
            // A blocked first batch must not hide other tags later in the book.
            let mut due: Vec<_> = self.entries.values().filter(|e| e.is_due_at(t)).collect();
            due.sort_unstable_by_key(|e| (e.due, &e.word));
            return self.round_from(due.into_iter(), t);
        }
        self.round_from(self.due_entries_at(ROUND_LIMIT, t).into_iter(), t)
    }

    pub fn weak_queue(&self) -> WeakQueue {
        self.weak_queue_at(now())
    }

    fn weak_entries_at(&self, t: u64) -> Vec<&Entry> {
        // Rank the whole due set before round_from applies ROUND_LIMIT.
        // Each word has one entry, regardless of how many tags it has.
        let mut due: Vec<_> = self.entries.values().filter(|e| e.is_due_at(t)).collect();
        due.sort_unstable_by_key(|&e| (e.stage, e.due, &e.word));
        due
    }

    fn weak_queue_at(&self, t: u64) -> WeakQueue {
        let due = self.weak_entries_at(t);
        WeakQueue {
            as_of: t,
            ready_count: due.len(),
            round: self.round_from(due.into_iter(), t),
        }
    }

    /// Keep the list and its first round in the same order, even on ties.
    fn focused_entries(&self, focus: ReviewFocus) -> Vec<&Entry> {
        let mut entries: Vec<_> = self.entries.values().filter(|e| focus.includes(e)).collect();
        entries.sort_unstable_by(|a, b| {
            let order = match focus {
                ReviewFocus::Wrong => b.last_forgot.cmp(&a.last_forgot),
                ReviewFocus::Stubborn => b.lapses.cmp(&a.lapses),
                ReviewFocus::Repeat => b.miss_streak.cmp(&a.miss_streak)
                    .then_with(|| b.last_forgot.cmp(&a.last_forgot)),
            };
            order.then_with(|| a.word.cmp(&b.word))
        });
        entries
    }

    pub fn focused_book(&self, focus: ReviewFocus) -> Vec<FocusBookItem> {
        self.focused_entries(focus)
            .into_iter()
            .map(|e| FocusBookItem {
                word: e.word.clone(),
                gloss: e.gloss.clone(),
                last_forgot: e.last_forgot,
                forgot_count: e.lapses,
                last_grade: e.last_grade.clone(),
                correct_streak: e.correct_streak,
                miss_streak: e.miss_streak,
                dictation_drill: e.dictation_drill,
            })
            .collect()
    }

    pub fn focused_round(&self, focus: ReviewFocus) -> ReviewRound {
        let t = now();
        let mut round = self.round_from(self.focused_entries(focus).into_iter(), t);
        if matches!(focus, ReviewFocus::Repeat) {
            for card in &mut round.cards {
                card.repeat = Some(RepeatCheck::at(&self.entries[&key(&card.word)], t));
            }
        }
        round
    }

    /// Use the same UTC day as progress_at. The ordinary Echo shortcut keeps
    /// its oldest-first order, even when the user has a large backlog.
    pub fn today_queue(&self) -> TodayQueue {
        self.today_queue_at(now())
    }

    fn today_queue_at(&self, t: u64) -> TodayQueue {
        self.queue_at(t, None)
    }

    /// The tag comes from the normalized stats snapshot. An empty or removed
    /// tag must never fall back to reviewing the whole wordbook.
    pub fn tag_queue(&self, tag: &str) -> TodayQueue {
        self.queue_at(now(), Some(tag))
    }

    fn overdue_entry(
        &self, word: &str, due: u64, before: u64, tag: Option<&str>, t: u64,
    ) -> Result<&Entry, GradeError> {
        self.entries
            .get(&key(word))
            .filter(|e| {
                e.word == word && e.due == due && due < before && before <= t
                    && e.is_due_at(t) && e.matches_queue_tag(tag)
            })
            .ok_or(GradeError::Stale)
    }

    /// Resolve only the requested batch. The oldest local dates can be far
    /// outside the first 30 cards of the risk-ranked queue.
    pub fn overdue_round(
        &self, items: &[(String, u64)], before: u64, tag: Option<&str>,
    ) -> Result<ReviewRound, GradeError> {
        if items.is_empty() || items.len() > ROUND_LIMIT {
            return Err(GradeError::Stale);
        }
        let t = now();
        let mut seen = HashSet::new();
        let mut entries = Vec::with_capacity(items.len());
        for (word, due) in items {
            if !seen.insert(word) {
                return Err(GradeError::Stale);
            }
            entries.push(self.overdue_entry(word, *due, before, tag, t)?);
        }
        Ok(self.round_from(entries.into_iter(), t))
    }

    /// Resolve the exact queue shown at click time, including later words and every page.
    /// Reject partial, reordered or differently filtered exports.
    pub(crate) fn queue_export_entries(
        &self,
        words: &[String],
        as_of: u64,
        tag: Option<&str>,
    ) -> Result<Vec<&Entry>, wordbook::Error> {
        if words.is_empty() {
            return Err(wordbook::Error::Empty);
        }
        if as_of / DAY != now() / DAY {
            return Err(wordbook::Error::Export);
        }
        let queue = self.queue_at(as_of, tag);
        if !queue.items.iter().map(|item| &item.word).eq(words) {
            return Err(wordbook::Error::Export);
        }
        words.iter()
            .map(|word| self.entries.get(&key(word)).ok_or(wordbook::Error::Export))
            .collect()
    }

    fn queue_copy_entries(
        &self,
        words: &[String],
        due: &[u64],
        as_of: u64,
        tag: Option<&str>,
    ) -> Result<Vec<&Entry>, wordbook::Error> {
        let entries = self.queue_export_entries(words, as_of, tag)?;
        // Rescheduling a word need not change its position in the queue.
        if !entries.iter().map(|e| e.due).eq(due.iter().copied()) {
            return Err(wordbook::Error::Export);
        }
        Ok(entries)
    }

    /// Only fetch answers on explicit copy. Keep notes, examples and other tags out of IPC.
    pub(crate) fn queue_meanings(
        &self,
        words: &[String],
        due: &[u64],
        as_of: u64,
        tag: Option<&str>,
    ) -> Result<Vec<String>, wordbook::Error> {
        let entries = self.queue_copy_entries(words, due, as_of, tag)?;
        Ok(entries.into_iter().map(|e| e.meaning().to_owned()).collect())
    }

    /// Stats covers the full UTC queue. Only the word goes on the front.
    pub(crate) fn queue_anki_tsv(
        &self,
        words: &[String],
        due: &[u64],
        as_of: u64,
    ) -> Result<String, wordbook::Error> {
        let entries = self.queue_copy_entries(words, due, as_of, None)?;
        anki_tsv_entries(entries)
    }

    pub(crate) fn weak_meanings(
        &self,
        snapshot: &WeakSnapshot,
    ) -> Result<Vec<String>, wordbook::Error> {
        self.weak_meanings_at(snapshot, now())
    }

    fn weak_meanings_at(
        &self,
        snapshot: &WeakSnapshot,
        t: u64,
    ) -> Result<Vec<String>, wordbook::Error> {
        let entries = self.weak_copy_entries_at(snapshot, t)?;
        Ok(entries.into_iter().map(|e| e.meaning().to_owned()).collect())
    }

    pub(crate) fn weak_anki_tsv(
        &self,
        snapshot: &WeakSnapshot,
    ) -> Result<String, wordbook::Error> {
        self.weak_anki_tsv_at(snapshot, now())
    }

    fn weak_anki_tsv_at(&self, snapshot: &WeakSnapshot, t: u64) -> Result<String, wordbook::Error> {
        anki_tsv_entries(self.weak_copy_entries_at(snapshot, t)?)
    }

    /// Both formats must resolve the same complete ranking shown in Stats.
    fn weak_copy_entries_at(
        &self,
        snapshot: &WeakSnapshot,
        t: u64,
    ) -> Result<Vec<&Entry>, wordbook::Error> {
        let next = snapshot.next_due.unwrap_or(u64::MAX);
        if snapshot.as_of > t
            || snapshot.as_of / DAY != t / DAY
            || next <= t
            // The WebView checks this deadline again before writing. A future
            // card moved earlier could invalidate the list during either export.
            || self.upcoming_entries(t + 1, next).next().is_some()
        {
            return Err(wordbook::Error::Export);
        }
        let entries = self.weak_entries_at(t);
        // Check every rank, including a changed stage that kept the same position.
        if entries.len() != snapshot.items.len()
            || entries.iter().zip(&snapshot.items).any(|(e, item)| {
                e.word != item.word
                    || e.due != item.due
                    || e.stage != item.stage
                    || e.due > snapshot.as_of
                    // A blank front cannot form a checklist item or an Anki note.
                    // JavaScript trim also treats a byte order mark as whitespace.
                    || e.word.chars().all(|c| c.is_whitespace() || c.is_control() || c == '\u{feff}')
            })
        {
            return Err(wordbook::Error::Export);
        }
        if entries.is_empty() {
            return Err(wordbook::Error::Empty);
        }
        Ok(entries)
    }

    /// Verify the entire risk-ranked queue before selecting overdue notes.
    /// The WebView supplies the start of today in the user's local time zone.
    pub(crate) fn overdue_anki_tsv(
        &self,
        words: &[String],
        due: &[u64],
        as_of: u64,
        before: u64,
    ) -> Result<String, wordbook::Error> {
        if before > as_of {
            return Err(wordbook::Error::Export);
        }
        let mut entries = self.queue_copy_entries(words, due, as_of, None)?;
        entries.retain(|e| e.due < before);
        if entries.is_empty() {
            return Err(wordbook::Error::Empty);
        }
        entries.sort_by_key(|e| e.due);
        anki_tsv_entries(entries)
    }

    /// The WebView supplies both local midnights, including any DST change.
    pub(crate) fn upcoming_entries(&self, start: u64, end: u64) -> impl Iterator<Item = &Entry> {
        self.entries.values().filter(move |e| {
            (start..end).contains(&e.due) && !e.archived && !e.mastered()
        })
    }

    pub(crate) fn upcoming_anki_tsv(
        &self,
        words: &[String],
        due: &[u64],
        start: u64,
        end: u64,
    ) -> Result<String, wordbook::Error> {
        // Each note must be unique, active and still due at the same instant.
        // Matching the live count also catches additions since the stats read.
        if !due.is_sorted()
            || due.iter().any(|d| !(start..end).contains(d))
            || self.upcoming_entries(start, end).count() != words.len()
        {
            return Err(wordbook::Error::Export);
        }
        self.local_queue_anki_tsv(words, due)
    }

    /// Both local queues verify the exact words and due seconds under the book lock.
    pub(crate) fn local_queue_anki_tsv(
        &self,
        words: &[String],
        due: &[u64],
    ) -> Result<String, wordbook::Error> {
        if words.is_empty() {
            return Err(wordbook::Error::Empty);
        }
        if words.len() != due.len() {
            return Err(wordbook::Error::Export);
        }
        let mut seen = HashSet::with_capacity(words.len());
        let mut entries = Vec::with_capacity(words.len());
        for (word, snapshot_due) in words.iter().zip(due) {
            if !seen.insert(key(word)) {
                return Err(wordbook::Error::Export);
            }
            let entry = self.entries.get(&key(word)).filter(|entry| {
                entry.word == *word && entry.due == *snapshot_due && !entry.archived && !entry.mastered()
            }).ok_or(wordbook::Error::Export)?;
            entries.push(entry);
        }
        anki_tsv_entries(entries)
    }

    fn ranked_queue_at(&self, t: u64, tag: Option<&str>) -> RankedQueue<'_> {
        self.ranked_queue_where(t, |e| e.matches_queue_tag(tag))
    }

    fn ranked_queue_where(&self, t: u64, include: impl Fn(&Entry) -> bool) -> RankedQueue<'_> {
        let mut ranked = Vec::new();
        let mut next_due: Option<u64> = None;
        let mut ready_count = 0;
        for e in self.entries.values() {
            if e.archived || e.mastered() {
                continue;
            }
            // Filter before computing wake-ups, risk order and the 30-card limit.
            if !include(e) {
                continue;
            }
            if e.due > t {
                next_due = Some(next_due.map_or(e.due, |next| next.min(e.due)));
                if e.due / DAY > t / DAY {
                    continue;
                }
            } else {
                ready_count += 1;
            }
            // For a decay curve R = exp(-elapsed / interval), elapsed at
            // review is one interval plus the overdue time. Rank by the
            // exponent's magnitude without computing exp or claiming a
            // calibrated recall probability. New words start at one day.
            let days = effective_interval(e).max(1.0);
            let overdue = t.saturating_sub(e.due) as f64 / (f64::from(days) * DAY as f64);
            ranked.push((overdue, e, days));
        }
        // Due now and later today both have zero overdue time. Earlier due
        // dates win ties, followed by the word for deterministic reloads.
        ranked.sort_unstable_by(|a, b| {
            b.0.total_cmp(&a.0)
                .then_with(|| a.1.due.cmp(&b.1.due))
                .then_with(|| a.1.word.cmp(&b.1.word))
        });
        RankedQueue { ranked, next_due, ready_count }
    }

    fn queue_at(&self, t: u64, tag: Option<&str>) -> TodayQueue {
        let RankedQueue { ranked, next_due, ready_count } = self.ranked_queue_at(t, tag);
        let round = self.round_from(ranked.iter().take(ready_count).map(|&(_, e, _)| e), t);
        let items = ranked
            .into_iter()
            .map(|(_, e, interval_days)| QueueItem {
                word: e.word.clone(),
                reading_quiz: e.reading_quiz,
                due: e.due,
                interval_days,
                plan_blocked: (!self.study_plans.limits.is_empty()).then(|| {
                    self.study_plans.blocked(&normalize_tags(&e.tags), e.is_new(), t).is_some()
                }),
            })
            .collect();
        TodayQueue { as_of: t, next_due, ready_count, items, round }
    }

    fn select_batch<'a>(
        &self, entries: impl Iterator<Item = &'a Entry>, t: u64,
    ) -> (Vec<&'a Entry>, Option<RoundPlan>) {
        let mut plan = None;
        let batch: Vec<_> = if self.study_plans.limits.is_empty() {
            entries.take(ROUND_LIMIT).collect()
        } else {
            let mut preview = self.study_plans.clone();
            let mut info = RoundPlan::default();
            let mut selected = Vec::with_capacity(ROUND_LIMIT);
            for entry in entries {
                let tags = normalize_tags(&entry.tags);
                let new = entry.is_new();
                if let Some(tag) = preview.blocked(&tags, new, t) {
                    let reason = if new { &mut info.blocked_new } else { &mut info.blocked_review };
                    reason.get_or_insert_with(|| tag.clone());
                    continue;
                }
                // Reserve only in the preview. Opening, skipping or abandoning
                // a batch must never spend the real daily allowance.
                preview.record(tags, new, t);
                info.eligible += 1;
                if selected.len() < ROUND_LIMIT {
                    selected.push(entry);
                }
            }
            plan = Some(info);
            selected
        };
        (batch, plan)
    }

    fn round_from<'a>(&self, entries: impl Iterator<Item = &'a Entry>, t: u64) -> ReviewRound {
        let (batch, plan) = self.select_batch(entries, t);
        self.make_round(batch, plan, t)
    }

    fn make_round(&self, batch: Vec<&Entry>, plan: Option<RoundPlan>, t: u64) -> ReviewRound {
        let cards = batch.into_iter()
            .map(|e| ReviewCard {
                word: e.word.clone(),
                reading_quiz: e.reading_quiz,
                gloss: e.gloss.clone(),
                definition: e.definition.clone(),
                encounters: e.encounters,
                added: e.added,
                stubborn: e.lapses >= STUBBORN_MIN_LAPSES,
                sightings: e.sightings.clone(),
                preview: preview_at_percent(e, self.interval_percent),
                repeat: None,
                leech_check: None,
            })
            .collect();
        ReviewRound { cards, progress: self.progress_at(t), plan }
    }

    pub fn due_count(&mut self) -> usize {
        self.due_count_at(now())
    }

    fn due_count_at(&mut self, t: u64) -> usize {
        if let Some(cached) = &self.due_cache {
            // A clock adjustment can make a previously due card ineligible.
            if cached.valid_at(t) {
                return cached.count;
            }
        }
        let mut count = 0;
        let mut next = u64::MAX;
        for e in self.entries.values().filter(|e| !e.archived && !e.mastered()) {
            if e.due <= t {
                count += 1;
            } else {
                next = next.min(e.due);
            }
        }
        self.due_cache = Some(DueCount { observed: t, next, count });
        count
    }

    /// 回响评分（SM-2）：更新 ease/间隔/due/stage，记录今日复习与连续天数，
    /// 原子落盘后返回最新学习统计。词不在遇见本返回 None。
    pub fn review_grade(&mut self, word: &str, grade: ReviewGrade) -> Option<EchoStats> {
        self.apply_grade(word, grade, GradeMode::Any).ok()
    }

    /// Interactive cards can become stale, e.g. after an automatic screen encounter.
    pub fn grade_due(&mut self, word: &str, grade: ReviewGrade) -> Result<EchoStats, GradeError> {
        self.apply_grade(word, grade, GradeMode::Due)
    }

    pub fn grade_overdue(
        &mut self, word: &str, grade: ReviewGrade, check: &OverdueCheck,
    ) -> Result<EchoStats, GradeError> {
        self.overdue_entry(word, check.due, check.before, check.tag.as_deref(), now())?;
        self.grade_due(word, grade)
    }

    /// Focused reviews allow early ratings, but recheck membership before saving.
    pub fn grade_focused(
        &mut self,
        focus: ReviewFocus,
        word: &str,
        grade: ReviewGrade,
    ) -> Result<EchoStats, GradeError> {
        if matches!(focus, ReviewFocus::Repeat) || !self.entries.get(&key(word)).is_some_and(|e| focus.includes(e)) {
            return Err(GradeError::Stale);
        }
        self.apply_grade(word, grade, GradeMode::Any)
    }

    pub fn grade_repeat(&mut self, word: &str, grade: ReviewGrade, check: RepeatCheck) -> Result<EchoStats, GradeError> {
        self.apply_grade(word, grade, GradeMode::Repeat(check))
    }

    // Ordinary reviews persist one answer at a time. Dictation training applies
    // these same changes to the complete batch before one atomic save.
    fn rate_entry(e: &mut Entry, grade: ReviewGrade, t: u64, keep_schedule: bool, percent: u8) -> ReviewEvent {
        let new = e.is_new();
        let was_mastered = e.mastered();
        if !keep_schedule {
            let (ease, iv) = calibration::schedule(e, grade, percent);
            if grade == ReviewGrade::Again && effective_interval(e) > 1.0 && iv <= 1.0 {
                e.interval_setbacks = e.interval_setbacks.saturating_add(1);
            }
            e.ease = ease;
            e.interval_days = iv;
            e.due = t.saturating_add((iv * DAY as f32) as u64);
            e.stage = stage_from_interval(iv);
        }
        e.reviews = e.reviews.saturating_add(1);
        if !was_mastered && e.mastered_at == 0 && e.mastered() {
            e.mastered_at = t;
        }
        if grade == ReviewGrade::Again {
            e.miss_streak = e.miss_streak.saturating_add(1);
            e.lapses = e.lapses.saturating_add(1);
            e.last_forgot = t;
            e.correct_streak = 0;
        } else {
            e.miss_streak = 0;
            e.dictation_drill = false;
        }
        if grade != ReviewGrade::Again && e.last_forgot > 0 {
            e.correct_streak = match grade {
                ReviewGrade::Good | ReviewGrade::Easy => e.correct_streak.saturating_add(1),
                ReviewGrade::Hard => 0,
                ReviewGrade::Again => 0,
            };
            if e.correct_streak >= WRONG_BOOK_CLEAR_STREAK {
                e.last_forgot = 0;
                e.correct_streak = 0;
                e.interval_setbacks = 0;
            }
        }
        e.reading_quiz = false;
        e.last_grade = grade.as_str().to_string();
        let gap = if e.last_reviewed == 0 { 0 } else { t.saturating_sub(e.last_reviewed) };
        e.last_reviewed = t;
        ReviewEvent { ts: t, correct: grade != ReviewGrade::Again, new_word: Some(new), elapsed_secs: Some(gap) }
    }

    fn apply_grade(&mut self, word: &str, grade: ReviewGrade, mode: GradeMode) -> Result<EchoStats, GradeError> {
        let t = now();
        let k = key(word);
        let e = self.entries.get_mut(&k).ok_or(GradeError::Stale)?;
        if e.leech_suspended {
            return Err(GradeError::Stale);
        }
        let requeue = matches!(mode, GradeMode::Practice) && grade == ReviewGrade::Again;
        let keep_schedule = match mode {
            GradeMode::Practice => grade == ReviewGrade::Good && e.due > t,
            GradeMode::Deck(deck, marker) => {
                if !self.review_decks.contains(&deck) || !marker.matches(e) || !deck.filter.matches(e, t) {
                    return Err(GradeError::Stale);
                }
                false
            }
            GradeMode::Due if !e.is_due_at(t) => return Err(GradeError::Stale),
            GradeMode::Repeat(check) => {
                if !ReviewFocus::Repeat.includes(e) || check != RepeatCheck::at(e, t) {
                    return Err(GradeError::Stale);
                }
                check.early
            }
            _ => false,
        };
        let tags = normalize_tags(&e.tags);
        let new = e.is_new();
        if self.study_plans.blocked(&tags, new, t).is_some() {
            return Err(if new { GradeError::NewLimit } else { GradeError::ReviewLimit });
        }
        let plan_day = self.study_plans.day.clone();
        self.study_plans.record(tags, new, t);
        // Only these fields change. Retain the definition, tags and sightings in place.
        let previous = RatingState::capture(e);
        // Both contributions use the same observation time. On failure the
        // speculative counts are dropped together with the encoded rows.
        if let ReviewCache::Ready(rows) = &mut self.review_cache {
            rows.counts.tally(e, |n| *n -= 1);
        }
        let event = Self::rate_entry(e, grade, t, keep_schedule, self.interval_percent);
        // A missed practice card is due in Echo immediately. Include the new due time
        // in the same cache update, atomic write and undo as the Again rating.
        if requeue {
            e.due = t;
        }
        let had_event_log = self.review_events.is_some();
        self.review_events.get_or_insert_with(Vec::new).push(event);
        if let ReviewCache::Ready(rows) = &mut self.review_cache {
            rows.counts.tally(e, |n| *n += 1);
        }
        let after = RatingState::capture(e);
        let undo = self.record_review_at(t);
        if self.save_review(Some(&k)).is_err() {
            if let Some(e) = self.entries.get_mut(&k) {
                previous.restore(e);
            }
            if let Some(events) = self.review_events.as_mut() {
                events.pop();
            }
            if !had_event_log {
                self.review_events = None;
            }
            self.undo_review_day(undo);
            self.study_plans.day = plan_day;
            return Err(GradeError::Save);
        }
        self.grade_revision += 1;
        self.last_grade = Some(GradeUndo {
            key: k, before: previous, after, day: undo, plan_day, had_event_log,
            dictations_before: None,
        });
        let mut stats = self.saved_stats_at(now());
        stats.undo_id = Some(self.grade_revision.to_string());
        Ok(stats)
    }

    pub fn undo_grade(&mut self, word: &str, undo_id: &str) -> Result<EchoStats, GradeError> {
        let undo = self.last_grade.as_ref().ok_or(GradeError::Stale)?;
        if self.grade_revision.to_string() != undo_id || undo.key != key(word) {
            return Err(GradeError::Stale);
        }
        let e = self.entries.get_mut(&undo.key).ok_or(GradeError::Stale)?;
        if e.archived || RatingState::capture(e) != undo.after {
            return Err(GradeError::Stale);
        }
        let event = self.review_events.as_mut().and_then(Vec::pop).ok_or(GradeError::Stale)?;
        if !undo.had_event_log {
            self.review_events = None;
        }
        undo.before.restore(e);
        let saved_plan_day = std::mem::replace(&mut self.study_plans.day, undo.plan_day.clone());
        let saved_day = self.daily_snapshot();
        let saved_sessions = undo.dictations_before.as_ref()
            .map(|before| std::mem::replace(&mut self.dictations, before.clone()));
        self.undo_review_day(undo.day.clone());
        // persist_edits invalidates both count and row caches only on success.
        if self.persist_edits().is_err() {
            let undo = self.last_grade.as_ref().unwrap();
            undo.after.restore(self.entries.get_mut(&undo.key).unwrap());
            self.review_events.get_or_insert_with(Vec::new).push(event);
            self.study_plans.day = saved_plan_day;
            if let Some(sessions) = saved_sessions {
                self.dictations = sessions;
            }
            self.undo_review_day(saved_day);
            return Err(GradeError::Save);
        }
        self.last_grade = None;
        Ok(self.saved_stats_at(now()))
    }

    // Only split our own empty snapshot, never user content or a file. If the
    // envelope changes, let the ordinary serializer write the entire book.
    fn try_save_cached(
        &self,
        cache: &mut ReviewCache,
        changed: Option<&str>,
    ) -> std::io::Result<bool> {
        if !self.persist
            || matches!(cache, ReviewCache::Oversized)
            || (changed.is_none() && matches!(cache, ReviewCache::Cold))
        {
            return Ok(false);
        }
        let empty = serde_json::to_string(&self.snapshot(Vec::<Entry>::new()))?;
        const EMPTY_ENTRIES: &str = r#""entries":[]"#;
        let Some(pos) = empty.find(EMPTY_ENTRIES) else {
            *cache = ReviewCache::Cold;
            return Ok(false);
        };
        let (prefix, suffix) = empty.as_bytes().split_at(pos + EMPTY_ENTRIES.len() - 1);
        if let ReviewCache::Ready(rows) = cache {
            if !rows.blocks[0].starts_with(prefix) {
                *cache = ReviewCache::Cold;
                return Ok(false);
            }
            if let Some(k) = changed {
                if !rows.refresh(k, &self.entries, REVIEW_CACHE_MAX_BYTES)? {
                    *cache = ReviewCache::Oversized;
                    return Ok(false);
                }
            }
        } else {
            *cache = ReviewRows::build(&self.entries, prefix, REVIEW_CACHE_MAX_BYTES)?;
        }
        let ReviewCache::Ready(rows) = cache else {
            return Ok(false);
        };
        let mut parts = Vec::with_capacity(rows.blocks.len() + 1);
        parts.extend(rows.blocks.iter().map(|block| std::io::IoSlice::new(block)));
        parts.push(std::io::IoSlice::new(suffix));
        crate::storage::atomic_write_slices(&self.path, &mut parts, true)?;
        Ok(true)
    }

    // Take the old cache out before changing it. Any encoding or write error
    // drops the speculative rows before the caller rolls back the grade.
    fn save_review(&mut self, changed: Option<&str>) -> std::io::Result<()> {
        let mut cache = std::mem::take(&mut self.review_cache);
        if !self.try_save_cached(&mut cache, changed)? {
            self.save_with(&[])?;
        }
        self.review_cache = cache;
        // Clear pending encounters only after the atomic write succeeds.
        self.dirty = false;
        self.last_flushed = Some(Instant::now());
        Ok(())
    }

    /// 旧版二值打分：记得 → Good，忘了 → Again（行为等价，保持兼容）
    pub fn review(&mut self, word: &str, remembered: bool) -> Option<EchoStats> {
        self.review_grade(word, if remembered { ReviewGrade::Good } else { ReviewGrade::Again })
    }

    // A grade may archive goal days during pruning. A later goal edit or
    // make-up is independent of that grade and must survive its undo.
    fn daily_snapshot(&self) -> DailyUndo {
        DailyUndo::History(self.daily_counts.clone(), self.best_streak,
            self.streak_prefix, self.check_ins.archived.clone())
    }

    /// 记录一次复习到当天计数（UTC 日），顺手裁剪 120 天前的记录、刷新 best_streak。
    /// 拆出时间参数是为了让测试能伪造历史日期。
    fn record_review_at(&mut self, ts: u64) -> DailyUndo {
        let utc_day = ts / DAY;
        if let Some(count) = self
            .rated_day
            .as_ref()
            .filter(|day| day.utc_day == utc_day)
            .and_then(|day| self.daily_counts.get_mut(&day.key))
            .filter(|n| **n > 0 && **n < u32::MAX)
        {
            let previous = *count;
            *count += 1;
            return DailyUndo::Increment { ts, previous };
        }

        // A first rating, date change or clock rollback can prune imported
        // keys and change both streaks. Restore all three on a failed save.
        let undo = self.daily_snapshot();
        let today_key = day_key(ts);
        let parsed = day_num(&today_key);
        let today_num = parsed.unwrap_or(0);
        let count = self.daily_counts.entry(today_key.clone()).or_default();
        *count = count.saturating_add(1);
        // Count before pruning. After a clock rollback the retained window
        // cannot grow backwards, so leave its previous boundary in place.
        let streak = self.streak_ending(today_num);
        // An older run may only exist in the counts or prefix about to be pruned.
        self.best_streak = self.best_streak_at(today_num, streak);
        let cutoff = today_num - KEEP_DAYS;
        if self.streak_prefix.is_none_or(|prefix| prefix.through < cutoff) {
            self.streak_prefix = (streak > KEEP_DAYS as u32).then(|| StreakPrefix {
                through: cutoff,
                days: streak - KEEP_DAYS as u32,
            });
        }
        self.daily_counts.retain(|date, &mut count| {
            let Some(day) = day_num(date) else { return false };
            if day > cutoff { return true; }
            self.check_ins.archive(date, day, count, self.daily_goal);
            false
        });
        self.rated_day = parsed.map(|_| RatedDay {
            utc_day,
            key: today_key,
            streak,
        });
        undo
    }

    fn undo_review_day(&mut self, undo: DailyUndo) {
        match undo {
            DailyUndo::Increment { ts, previous } => {
                // Recreate the key only on failure. The streak did not change.
                self.daily_counts.insert(day_key(ts), previous);
            }
            DailyUndo::History(counts, best, prefix, archived) => {
                self.daily_counts = counts;
                self.check_ins.archived = archived;
                self.streak_prefix = prefix;
                self.best_streak = best;
                self.rated_day = None;
            }
        }
    }

    /// 连续复习天数：今天还没复习时从昨天往前数，给今天留缓冲
    fn streak_ending(&self, today_num: i64) -> u32 {
        let mut n = 0u32;
        let mut d = today_num;
        loop {
            // A clock rollback can recreate a daily entry inside the pruned
            // run. Join the prefix before reading that entry, counting it once.
            if let Some(prefix) = self.streak_prefix.filter(|p| p.through >= d) {
                let age = prefix.through.abs_diff(d);
                if age < u64::from(prefix.days) {
                    return n.saturating_add(prefix.days - age as u32);
                }
            }
            if self.daily_counts.get(&key_of_day_num(d)).is_some_and(|&count| count > 0) {
                n += 1;
            } else if d != today_num {
                return n; // Only today may still be empty.
            }
            d -= 1;
        }
    }

    /// 设置每日复习目标（收敛 5..=100），原子落盘后返回最新统计
    pub fn set_goal(&mut self, goal: u32) -> std::io::Result<EchoStats> {
        self.set_goal_at(goal, now())
    }

    pub fn tag_plans(&self) -> Vec<TagPlanProgress> {
        self.study_plans.progress(now())
    }

    pub fn set_tag_plan(
        &mut self, tag: String, limits: Option<TagLimits>,
    ) -> Result<Vec<TagPlanProgress>, &'static str> {
        let previous = self.study_plans.limits.get(&tag).copied();
        if let Some(value) = limits {
            if value.new_limit > 999 || value.review_limit > 999 {
                return Err("planInvalid");
            }
            if tag.trim().is_empty() || tag.chars().count() > MAX_TAG_LEN
                || !self.entries.values().any(|e| e.matches_queue_tag(Some(&tag)))
            {
                return Err("planTagMissing");
            }
            self.study_plans.limits.insert(tag.clone(), value);
        } else if self.study_plans.limits.remove(&tag).is_none() {
            return Err("planTagMissing");
        }
        if self.save_review(None).is_err() {
            match previous {
                Some(old) => { self.study_plans.limits.insert(tag, old); }
                None => { self.study_plans.limits.remove(&tag); }
            }
            return Err("planSaveFailed");
        }
        Ok(self.tag_plans())
    }

    /// 词条四档评分的下次间隔预览；词不在遇见本返回 None
    pub fn preview(&self, word: &str) -> Option<IntervalPreview> {
        self.entries.get(&key(word)).map(|e| preview_at_percent(e, self.interval_percent))
    }

    fn progress_at(&self, t: u64) -> ReviewProgress {
        // A synchronous save may finish on a different day. Always use the
        // response timestamp and read the live goal, including after set_goal.
        if let Some(day) = self.rated_day.as_ref().filter(|day| day.utc_day == t / DAY) {
            return ReviewProgress {
                today_reviewed: self.daily_counts.get(&day.key).copied().unwrap_or(0),
                daily_goal: self.daily_goal,
                current_streak: day.streak,
            };
        }
        let today = day_key(t);
        ReviewProgress {
            today_reviewed: self.daily_counts.get(&today).copied().unwrap_or(0),
            daily_goal: self.daily_goal,
            current_streak: self.streak_ending(day_num(&today).unwrap_or(0)),
        }
    }

    fn counts_at(&self, t: u64) -> ReviewCounts {
        if let ReviewCache::Ready(rows) = &self.review_cache {
            if rows.counts.due.valid_at(t) {
                return rows.counts;
            }
        }
        let mut counts = ReviewCounts::empty(t);
        for e in self.entries.values() {
            counts.tally(e, |n| *n += 1);
        }
        counts
    }

    // Check the clock after sync and rename, including writes spanning a due
    // time. Publish the refreshed counts only after a successful save.
    fn saved_stats_at(&mut self, t: u64) -> EchoStats {
        let counts = self.counts_at(t);
        if let ReviewCache::Ready(rows) = &mut self.review_cache {
            rows.counts = counts;
        }
        self.due_cache = Some(counts.due);
        self.stats_at(t, counts)
    }

    /// 回响复习的完整学习统计
    pub fn echo_stats(&self) -> EchoStats {
        let t = now();
        self.stats_at(t, self.counts_at(t))
    }

    fn stats_at(&self, t: u64, counts: ReviewCounts) -> EchoStats {
        let progress = self.progress_at(t);
        EchoStats {
            undo_id: None,
            due_count: counts.due.count,
            today_reviewed: progress.today_reviewed,
            daily_goal: progress.daily_goal,
            current_streak: progress.current_streak,
            best_streak: self.best_streak,
            mastered_count: counts.mastered,
            learning_count: counts.learning,
            new_count: counts.new,
            total_active: counts.mastered + counts.learning + counts.new,
        }
    }

    pub fn vocabulary_stats(&self) -> VocabularyStats {
        self.vocabulary_stats_at(now())
    }

    // 旧词本可能已有逐日次数，但缺少最佳纪录。统计读取与评分裁剪前
    // 都要补算，保留已存纪录。今天和昨天的连续段已由 current 覆盖。
    fn best_streak_at(&self, today: i64, current: u32) -> u32 {
        let mut best = self.best_streak.max(current);
        if let Some(prefix) = self.streak_prefix.filter(|p| p.through <= today) {
            best = best.max(prefix.days);
        }
        for (date, &count) in &self.daily_counts {
            let Some(day) = day_num(date) else { continue };
            if count == 0 || day >= today - 1 || key_of_day_num(day) != *date {
                continue;
            }
            // 每段只从最后一个学习日向前数，沿用跨越 120 天边界的计算。
            if !self.daily_counts.get(&key_of_day_num(day + 1)).is_some_and(|&n| n > 0) {
                best = best.max(self.streak_ending(day));
            }
        }
        best
    }

    fn vocabulary_stats_at(&self, t: u64) -> VocabularyStats {
        let today = t / DAY;
        let progress = self.progress_at(t);
        let mut stats = VocabularyStats {
            total: self.entries.len(),
            backlog_undo: self.backlog_summary(),
            retention: retention::Snapshot::new(today),
            dictation: self.dictation_report(),
            tag_plans: self.study_plans.progress(t),
            daily_goal: progress.daily_goal,
            current_streak: progress.current_streak,
            best_streak: self.best_streak_at(today as i64, progress.current_streak),
            ..Default::default()
        };
        let mut counts = ReviewCounts::empty(t);
        let mut load = review_load::LoadBuilder::new(t);
        let mut trend_added = [0usize; 30];
        let mut trend_mastered = [0usize; 30];
        for e in self.entries.values() {
            counts.tally(e, |n| *n += 1);
            stats.archived += usize::from(e.archived);
            let tags = normalize_tags(&e.tags);
            load.tally(e, &tags);
            stats.retention.tally(e, today);
            if tags.is_empty() {
                stats.untagged.tally(e, t);
            }
            for tag in tags {
                stats.tags.entry(tag).or_default().tally(e, t);
            }
            // 新增按当前词本的首次收录时间统计，含归档，跳过未知及未来时间。
            if e.added > 0 && e.added <= t {
                let age = today - e.added / DAY;
                stats.today.added += usize::from(age == 0);
                stats.last_7.added += usize::from(age < 7);
                stats.last_30.added += usize::from(age < 30);
                if age < trend_added.len() as u64 {
                    trend_added[age as usize] += 1;
                }
            }
            if e.mastered_at > 0 && e.mastered_at <= t {
                let age = today - e.mastered_at / DAY;
                if age < trend_mastered.len() as u64 {
                    trend_mastered[age as usize] += 1;
                }
            }
        }
        (stats.forecast, stats.workload) = load.finish(stats.total, stats.daily_goal).into_stats();
        stats.mastered = counts.mastered;
        stats.due = counts.due.count;
        stats.weak_queue = WeakSnapshot {
            as_of: t,
            next_due: (counts.due.next != u64::MAX).then_some(counts.due.next),
            items: self.weak_entries_at(t).into_iter()
                .map(|e| WeakItem { word: e.word.clone(), due: e.due, stage: e.stage })
                .collect(),
        };
        stats.learning = counts.new + counts.learning - stats.due;

        // 只读取窗口内的 UTC 日键。多次评分和已删除词的历史仍计入完成量。
        stats.today.reviewed = u64::from(progress.today_reviewed);
        for (age, day) in stats.review_heatmap.iter_mut().rev().enumerate() {
            let date = key_of_day_num(today as i64 - age as i64);
            let reviewed = if age == 0 {
                progress.today_reviewed
            } else if age as u64 > today {
                0 // Unix 纪元前的日期只占位，不能重复计算 1970-01-01。
            } else {
                self.daily_counts.get(&date).copied().unwrap_or_default()
            };
            *day = ReviewDay { date, reviewed };
            if age < 7 {
                stats.recent_reviews[6 - age] = day.clone();
                stats.last_7.reviewed += u64::from(reviewed);
            }
            stats.last_30.reviewed += u64::from(reviewed);
        }
        for (age, day) in stats.activity_trend.iter_mut().rev().enumerate() {
            let review = &stats.review_heatmap[29 - age];
            day.date.clone_from(&review.date);
            day.added = trend_added[age];
            day.mastered = trend_mastered[age];
            day.reviewed = review.reviewed as u64;
        }
        stats
    }

    /// 遇见周报数据：本周遇见/重逢、连续天数、掌握分布、来源应用与高频词
    pub fn weekly_stats(&self) -> WeeklyReport {
        let t = now();
        let week_ago = t - 7 * DAY;
        let stats = self.echo_stats();
        let mut r = WeeklyReport {
            current_streak: stats.current_streak,
            best_streak: stats.best_streak,
            mastered: stats.mastered_count,
            learning: stats.learning_count,
            new_count: stats.new_count,
            review_events: self.review_events.clone(),
            daily_goal: self.daily_goal,
            dictation_rounds: self.weekly_dictations(),
            ..Default::default()
        };
        let mut apps: HashMap<&str, u32> = HashMap::new();
        let mut tops: Vec<(&Entry, u32)> = vec![];
        for e in self.entries.values() {
            if e.last_seen < week_ago {
                continue;
            }
            r.week_words += 1;
            if e.added >= week_ago {
                r.fresh += 1;
            }
            let mut week_n = u32::from(e.added >= week_ago);
            for s in &e.sightings {
                if s.ts >= week_ago {
                    week_n += 1;
                    if !s.app.is_empty() {
                        *apps.entry(s.app.as_str()).or_insert(0) += 1;
                    }
                }
            }
            r.encounters += week_n;
            tops.push((e, week_n));
        }
        r.reunions = r.encounters.saturating_sub(r.fresh as u32);
        let today_num = day_num(&day_key(t)).unwrap_or(0);
        for back in 0..7 {
            if let Some(n) = self.daily_counts.get(&key_of_day_num(today_num - back)) {
                r.reviews_week += n;
            }
        }
        let mut app_list: Vec<ReportApp> = apps
            .into_iter()
            .map(|(app, count)| ReportApp { app: app.to_string(), count })
            .collect();
        app_list.sort_by(|a, b| b.count.cmp(&a.count).then(a.app.cmp(&b.app)));
        app_list.truncate(3);
        r.top_apps = app_list;
        tops.sort_by(|a, b| b.1.cmp(&a.1).then(b.0.encounters.cmp(&a.0.encounters)));
        r.top_words = tops
            .into_iter()
            .take(5)
            .map(|(e, week_n)| {
                let s = e.sightings.iter().rev().find(|s| s.ts >= week_ago).or(e.sightings.last());
                ReportWord {
                    word: e.word.clone(),
                    gloss: e.gloss.clone(),
                    encounters: week_n,
                    sentence: s.map(|s| s.sentence.clone()).unwrap_or_default(),
                    app: s.map(|s| s.app.clone()).unwrap_or_default(),
                }
            })
            .collect();
        r
    }

    pub fn words(&self) -> Vec<String> {
        self.entries.keys().cloned().collect()
    }

    pub fn focus_snapshot(&mut self, revision: Option<u64>) -> FocusSnapshot {
        FocusSnapshot {
            revision: self.word_revision,
            words: (revision != Some(self.word_revision)).then(|| self.words()),
            due: self.due_count(),
        }
    }

    /// Apply one label to a snapshot of selected words, without rewriting
    /// their notes, flags or schedules from a potentially stale editor.
    pub fn batch_tag(&mut self, words: &[String], tag: &str, remove: bool) -> Result<TagReport, &'static str> {
        let tag = tag.trim().to_lowercase();
        if tag.is_empty() || tag.chars().count() > MAX_TAG_LEN || tag.contains([',', '，', '、', ';', '；']) {
            return Err("lexTagInvalid");
        }
        let mut tags = HashMap::new();
        let mut undo = Vec::new();
        for word in words {
            let k = key(word);
            if tags.contains_key(&k) {
                continue;
            }
            let Some(entry) = self.entries.get_mut(&k) else { continue };
            let present = entry.tags.contains(&tag);
            if remove && present {
                undo.push((k.clone(), entry.tags.clone()));
                entry.tags.retain(|t| t != &tag);
            } else if !remove && !present && entry.tags.len() < MAX_TAGS {
                undo.push((k.clone(), entry.tags.clone()));
                entry.tags.push(tag.clone());
            }
            tags.insert(k, entry.tags.clone());
        }
        if !undo.is_empty() && self.persist_edits().is_err() {
            for (word, previous) in undo {
                if let Some(entry) = self.entries.get_mut(&word) {
                    entry.tags = previous;
                }
            }
            return Err("lexTagFailed");
        }
        Ok(TagReport { changed: undo.len(), tags })
    }

    /// 用户编辑：释义/笔记/标签/星标/归档一次写全。词条不存在返回 None。
    pub fn update_entry(
        &mut self,
        word: &str,
        gloss: &str,
        note: &str,
        tags: &[String],
        starred: bool,
        archived: bool,
    ) -> Option<Entry> {
        let e = self.entries.get_mut(&key(word))?;
        e.gloss = gloss.trim().to_string();
        e.note = note.trim().to_string();
        e.tags = normalize_tags(tags);
        e.starred = starred;
        e.set_archive(archived);
        let out = e.clone();
        self.mark_dirty();
        self.flush_now();
        Some(out)
    }

    /// 一键星标/取消星标，返回更新后的词条
    pub fn toggle_star(&mut self, word: &str) -> Option<Entry> {
        let e = self.entries.get_mut(&key(word))?;
        e.starred = !e.starred;
        let out = e.clone();
        self.mark_dirty();
        self.flush_now();
        Some(out)
    }

    /// 一键归档/取消归档（归档即退出回响队列），返回更新后的词条
    pub fn toggle_archive(&mut self, word: &str) -> Option<Entry> {
        let e = self.entries.get_mut(&key(word))?;
        e.set_archive(!e.archived);
        let out = e.clone();
        self.mark_dirty();
        self.flush_now();
        Some(out)
    }

    /// 备份恢复：merge=true 并入（计数取大、遇见记录并集去重），false 整体替换。
    /// 返回 (新增词条数, 合并/覆盖的既有词条数)。
    pub fn import_entries(&mut self, list: Vec<Entry>, merge: bool) -> (usize, usize) {
        if !merge || !list.is_empty() {
            self.close_import_undo();
            self.backlog_preview = None;
            self.backlog_undo = None;
        }
        if !merge {
            self.entries.clear();
            self.focus_pending.clear();
        }
        let (mut added, mut updated) = (0usize, 0usize);
        for mut e in list {
            let k = key(&e.word);
            if k.is_empty() {
                continue;
            }
            e.word = k.clone();
            e.tags = normalize_tags(&e.tags);
            e.note = e.note.trim().to_string();
            e.migrate_schedule();
            match self.entries.entry(k) {
                std::collections::hash_map::Entry::Vacant(v) => {
                    v.insert(e);
                    added += 1;
                }
                std::collections::hash_map::Entry::Occupied(mut o) => {
                    if merge {
                        merge_entry(o.get_mut(), e);
                    } else {
                        o.insert(e);
                    }
                    updated += 1;
                }
            }
        }
        // A full backup can replace the graded entry even under the same key.
        self.last_grade = None;
        // 覆盖式导入会先清空词条表：无论 merge/replace 统一重建索引
        self.rebuild_index();
        self.mark_dirty();
        self.flush_now();
        (added, updated)
    }

    /// Anki Basic notes. Keep the visible card layout and also export searchable tags.
    pub fn export_tsv(&self, path: &std::path::Path) -> Result<PathBuf, wordbook::Error> {
        self.export_tsv_with_options(path, AnkiExportOptions::default())
    }

    pub fn export_tsv_with_options(
        &self,
        path: &std::path::Path,
        options: AnkiExportOptions,
    ) -> Result<PathBuf, wordbook::Error> {
        Self::export_tsv_entries(path, self.ordered_entries(), options)
    }

    /// Export one normalized tag without duplicating a word that carries it once.
    pub fn export_tsv_for_tag(
        &self,
        path: &std::path::Path,
        tag: &str,
    ) -> Result<PathBuf, wordbook::Error> {
        self.export_tsv_for_tag_with_options(path, tag, AnkiExportOptions::default())
    }

    pub fn export_tsv_for_tag_with_options(
        &self,
        path: &std::path::Path,
        tag: &str,
        options: AnkiExportOptions,
    ) -> Result<PathBuf, wordbook::Error> {
        let wanted = normalize_tags(&[tag.to_string()])
            .into_iter()
            .next()
            .ok_or(wordbook::Error::Empty)?;
        let entries = self
            .ordered_entries()
            .into_iter()
            .filter(|e| normalize_tags(&e.tags).contains(&wanted));
        Self::export_tsv_entries(path, entries, options)
    }

    /// Use the requested order and the current saved entries. A missing or
    /// empty selection must never fall back to exporting the whole book.
    pub fn export_tsv_for_words(
        &self,
        path: &std::path::Path,
        words: &[String],
    ) -> Result<PathBuf, wordbook::Error> {
        self.export_tsv_for_words_with_options(path, words, AnkiExportOptions::default())
    }

    pub fn export_tsv_for_words_with_options(
        &self,
        path: &std::path::Path,
        words: &[String],
        options: AnkiExportOptions,
    ) -> Result<PathBuf, wordbook::Error> {
        let mut seen = HashSet::new();
        let entries = words.iter().filter_map(|word| {
            let entry = self.entries.get(&key(word))?;
            seen.insert(entry.word.as_str()).then_some(entry)
        });
        Self::export_tsv_entries(path, entries, options)
    }

    fn export_tsv_entries<'a>(
        path: &std::path::Path,
        entries: impl IntoIterator<Item = &'a Entry>,
        options: AnkiExportOptions,
    ) -> Result<PathBuf, wordbook::Error> {
        let mut out = String::from(ANKI_HEADER);
        for e in entries {
            if e.word.trim().is_empty() {
                continue;
            }
            let mut front = e.word.clone();
            if options.include_examples {
                if let Some(s) = e.sightings.last().filter(|s| !s.sentence.trim().is_empty()) {
                    front.push('\n');
                    front.push_str(&cloze_blank(&s.sentence, &e.word));
                }
            }
            let labels = if options.include_tags {
                e.tags.iter()
                    .map(|t| format!("#{t}"))
                    .collect::<Vec<_>>()
                    .join(" ")
            } else {
                String::new()
            };
            let mut back_parts = vec![e.meaning()];
            if options.include_notes && !e.note.trim().is_empty() {
                back_parts.push(e.note.trim());
            }
            if !labels.is_empty() {
                back_parts.push(&labels);
            }
            let back = back_parts
                .into_iter()
                .filter(|part| !part.is_empty())
                .collect::<Vec<_>>()
                .join("\n");
            let tags = if options.include_tags { e.tags.as_slice() } else { &[] };
            push_anki_row(&mut out, &front, &back, tags);
        }
        if out.len() == ANKI_HEADER.len() {
            return Err(wordbook::Error::Empty);
        }
        crate::storage::atomic_write_unique(path, out.as_bytes(), true)
            .map_err(|_| wordbook::Error::Export)
    }

    /// 导出 CSV（UTF-8 BOM，RFC 4180 引用 + 公式注入防护，Excel / Anki 可直接导入）
    pub fn export_csv(&self, path: &std::path::Path) -> std::io::Result<PathBuf> {
        let mut out = String::from("\u{feff}word,meaning,encounters,context,app,definition\n");
        for e in self.ordered_entries() {
            let (ctx, app) = e
                .sightings
                .last()
                .map(|s| (s.sentence.as_str(), s.app.as_str()))
                .unwrap_or(("", ""));
            out.push_str(&format!(
                "{},{},{},{},{},{}\n",
                csv_cell(&e.word),
                csv_cell(&e.gloss),
                e.encounters,
                csv_cell(ctx),
                csv_cell(app),
                csv_cell(&e.definition)
            ));
        }
        crate::storage::atomic_write_unique(path, out.as_bytes(), true)
    }
}

/// RFC 4180：字段一律加引号，内部 `"` 变 `""`，逗号/换行留在引号里原样输出；
/// 公式注入防护：以 `=`、`+`、`-`、`@`、`\t`、`\r` 开头的字段在引号内前缀 `'`，
/// 表格软件打开时不会被当成公式执行。
fn csv_needs_prefix(s: &str) -> bool {
    // Double an existing protective apostrophe too, so Glance CSV can round-trip it.
    s.trim_start_matches('\'').starts_with(['=', '+', '-', '@', '\t', '\r'])
}

fn csv_cell(s: &str) -> String {
    let mut body = s.replace('"', "\"\"");
    if csv_needs_prefix(&body) {
        body.insert(0, '\'');
    }
    format!("\"{body}\"")
}

// Match String.trim() in masteredExportRows, including its two differences
// from Rust's Unicode whitespace set.
fn blank_mastered_word(word: &str) -> bool {
    word.chars()
        .all(|c| c == '\u{feff}' || (c != '\u{85}' && c.is_whitespace()))
}

/// Validate the visible rows, then write the original Copy JSON bytes unchanged.
pub fn export_mastered_json(path: &std::path::Path, json: &str) -> std::io::Result<PathBuf> {
    use serde_json::{Map, Value};

    // Named fields let Serde reject duplicate keys before they can be collapsed
    // into a map. Collecting extra fields also limits each row to a JSON object.
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Row {
        word: String,
        mastered_at_utc: Value,
        #[serde(default, rename = "meaning")]
        _meaning: String,
        #[serde(default, rename = "note")]
        _note: String,
        #[serde(flatten)]
        extra: Map<String, Value>,
    }

    let rows: Vec<Row> =
        serde_json::from_str(json).map_err(|_| std::io::ErrorKind::InvalidInput)?;
    if rows.is_empty() || !json.ends_with('\n') {
        return Err(std::io::ErrorKind::InvalidInput.into());
    }
    for row in rows {
        if blank_mastered_word(&row.word)
            || !matches!(row.mastered_at_utc, Value::Null | Value::String(_))
            || !row.extra.is_empty()
        {
            return Err(std::io::ErrorKind::InvalidInput.into());
        }
    }
    crate::storage::atomic_write_unique(path, json.as_bytes(), true)
}

/// Preserve the exact one-line JSON snapshot produced by the compact copy action.
pub fn export_mastered_json_compact(
    path: &std::path::Path,
    json: &str,
) -> std::io::Result<PathBuf> {
    use serde_json::{Map, Value};

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Row {
        word: String,
        mastered_at_utc: Value,
        #[serde(default, rename = "meaning")]
        _meaning: String,
        #[serde(default, rename = "note")]
        _note: String,
        #[serde(flatten)]
        extra: Map<String, Value>,
    }

    let compact = {
        let mut in_string = false;
        let mut escaped = false;
        let mut valid = true;
        for ch in json.chars() {
            if in_string {
                if escaped {
                    escaped = false;
                } else if ch == '\\' {
                    escaped = true;
                } else if ch == '"' {
                    in_string = false;
                } else if matches!(ch, '\r' | '\n' | '\u{85}' | '\u{2028}' | '\u{2029}') {
                    valid = false;
                    break;
                }
            } else if ch == '"' {
                in_string = true;
            } else if ch.is_whitespace() || matches!(ch, '\u{85}' | '\u{2028}' | '\u{2029}') {
                valid = false;
                break;
            }
        }
        valid && !in_string && !escaped
    };
    if !compact {
        return Err(std::io::ErrorKind::InvalidInput.into());
    }
    let rows: Vec<Row> =
        serde_json::from_str(json).map_err(|_| std::io::ErrorKind::InvalidInput)?;
    if rows.is_empty() {
        return Err(std::io::ErrorKind::InvalidInput.into());
    }
    for row in rows {
        if blank_mastered_word(&row.word)
            || !matches!(row.mastered_at_utc, Value::Null | Value::String(_))
            || !row.extra.is_empty()
        {
            return Err(std::io::ErrorKind::InvalidInput.into());
        }
    }
    crate::storage::atomic_write_unique(path, json.as_bytes(), true)
}

/// Preserve the visible snapshot, including the UI's CSV escaping and formula guards.
pub fn export_mastered_csv(path: &std::path::Path, csv: &str) -> std::io::Result<PathBuf> {
    if !wordbook::valid_mastered_csv(csv) {
        return Err(std::io::ErrorKind::InvalidInput.into());
    }
    crate::storage::atomic_write_unique(path, csv.as_bytes(), true)
}

/// Preserve the exact headerless CSV snapshot produced by the mastered-word copy action.
pub fn export_mastered_csv_rows(path: &std::path::Path, csv: &str) -> std::io::Result<PathBuf> {
    if !wordbook::valid_mastered_csv_rows(csv) {
        return Err(std::io::ErrorKind::InvalidInput.into());
    }
    crate::storage::atomic_write_unique(path, csv.as_bytes(), true)
}

/// The UI escapes tabs and line breaks inside cells. Check the shape without
/// re-encoding the text so the file matches Copy TSV byte for byte.
pub fn export_mastered_tsv(path: &std::path::Path, tsv: &str) -> std::io::Result<PathBuf> {
    const HEADER: &str = "word\tmasteredAtUtc\tmeaning\tnote\n";
    let Some(rows) = tsv.strip_prefix(HEADER).and_then(|s| s.strip_suffix('\n')) else {
        return Err(std::io::ErrorKind::InvalidInput.into());
    };
    for row in rows.split('\n') {
        let mut fields = row.split('\t');
        let word = fields.next().unwrap_or_default();
        if blank_mastered_word(word) || fields.count() != 3 || row.contains('\r') {
            return Err(std::io::ErrorKind::InvalidInput.into());
        }
    }
    crate::storage::atomic_write_unique(path, tsv.as_bytes(), true)
}

/// Preserve the exact Copy plain text bytes. Reject a partial or non-canonical
/// list before creating the download directory or a temporary file.
pub fn export_mastered_plain_text(path: &std::path::Path, text: &str) -> std::io::Result<PathBuf> {
    let Some(body) = text.strip_suffix('\n') else {
        return Err(std::io::ErrorKind::InvalidInput.into());
    };
    for word in body.split('\n') {
        if word.is_empty()
            || word.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}') != word
            || word.contains(|c: char| c.is_control() || matches!(c, '\u{2028}' | '\u{2029}'))
        {
            return Err(std::io::ErrorKind::InvalidInput.into());
        }
    }
    crate::storage::atomic_write_unique(path, text.as_bytes(), true)
}

/// A–Z is a flat list. Date sorts add localized headings and a blank line
/// before each group of words. Keep the exact bytes produced by Copy Markdown.
pub fn export_mastered_markdown_list(
    path: &std::path::Path,
    markdown: &str,
) -> std::io::Result<PathBuf> {
    fn valid_list(rows: &str) -> bool {
        rows.starts_with("- **")
            && rows.split('\n').all(|line| {
                if let Some(detail) = line.strip_prefix("  - ") {
                    return !detail.trim().is_empty();
                }
                let Some(item) = line.strip_prefix("- **") else {
                    return false;
                };
                match item.split_once("** — ") {
                    Some((word, meaning)) => {
                        !blank_mastered_word(word) && !meaning.trim().is_empty()
                    }
                    None => item
                        .strip_suffix("**")
                        .is_some_and(|word| !blank_mastered_word(word)),
                }
            })
    }

    let Some(body) = markdown.strip_suffix('\n') else {
        return Err(std::io::ErrorKind::InvalidInput.into());
    };
    let valid = if let Some(groups) = body.strip_prefix("## ") {
        groups.split("\n\n## ").all(|group| {
            group.split_once("\n\n").is_some_and(|(title, rows)| {
                !title.trim().is_empty() && !title.contains('\n') && valid_list(rows)
            })
        })
    } else {
        valid_list(body)
    };
    if !valid || body.contains('\r') {
        return Err(std::io::ErrorKind::InvalidInput.into());
    }
    crate::storage::atomic_write_unique(path, markdown.as_bytes(), true)
}

/// Preserve the visible Markdown table snapshot and never replace an existing file.
pub fn export_mastered_markdown(path: &std::path::Path, markdown: &str) -> std::io::Result<PathBuf> {
    const HEADER: &str = "| word | masteredAtUtc | meaning | note |\n| --- | --- | --- | --- |\n";
    if !markdown.starts_with(HEADER)
        || !markdown.ends_with('\n')
        || markdown[HEADER.len()..].trim().is_empty()
    {
        return Err(std::io::ErrorKind::InvalidInput.into());
    }
    crate::storage::atomic_write_unique(path, markdown.as_bytes(), true)
}

/// Localized snapshot from the stats view. The header, 30 days, month, two weeks
/// and change share one schema. Never read a second, potentially different day.
pub fn export_review_stats_csv(
    path: &std::path::Path,
    rows: &[[String; 9]],
) -> std::io::Result<PathBuf> {
    if rows.len() != 1 + 30 + 4
        || rows.iter().flatten().any(|s| s.len() > 128 || s.contains(['\r', '\n']))
    {
        return Err(std::io::ErrorKind::InvalidInput.into());
    }
    let mut out = String::from("\u{feff}");
    for row in rows {
        for (column, field) in row.iter().enumerate() {
            if column != 0 {
                out.push(',');
            }
            // Keep signed differences numeric. All other fields use the wordbook CSV protections.
            if let Ok(value) = field.parse::<i64>() {
                out.push_str(&value.to_string());
            } else {
                out.push_str(&csv_cell(field));
            }
        }
        out.push_str("\r\n");
    }
    crate::storage::atomic_write_unique(path, out.as_bytes(), true)
}

/// The UI formats the snapshot in the current language. Save its UTF-8 bytes without a BOM.
pub fn export_review_calendar_ics(path: &std::path::Path, ics: &str) -> std::io::Result<PathBuf> {
    if ics.len() > 8192
        || !ics.starts_with("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")
        || !ics.ends_with("END:VEVENT\r\nEND:VCALENDAR\r\n")
        || !(1..=FORECAST_DAYS).contains(&ics.matches("\r\nBEGIN:VEVENT\r\n").count())
    {
        return Err(std::io::ErrorKind::InvalidInput.into());
    }
    crate::storage::atomic_write_unique(path, ics.as_bytes(), true)
}

fn push_sighting(e: &mut Entry, sentence: String, app: &str, ts: u64) {
    if e.sightings.last().map(|s| s.sentence == sentence).unwrap_or(false) {
        return;
    }
    e.sightings.push(Sighting { sentence, app: app.to_string(), ts });
    if e.sightings.len() > MAX_SIGHTINGS {
        let drop = e.sightings.len() - MAX_SIGHTINGS;
        e.sightings.drain(..drop);
    }
}

/// 标签规范化：trim、小写、去重（保序）、每个 ≤24 字符、每词 ≤10 条。
/// 与前端 helpers.js 的 parseTagsInput 口径一致。
pub fn normalize_tags(tags: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for t in tags {
        let t: String = t.trim().to_lowercase().chars().take(MAX_TAG_LEN).collect();
        if !t.is_empty() && !out.contains(&t) {
            out.push(t);
        }
        if out.len() >= MAX_TAGS {
            break;
        }
    }
    out
}

/// 并集合并一条词条：计数/进度取大，遇见记录按 (时间, 句子) 并集去重，
/// 标签并集、星标/归档取或，文本字段取较新的一侧，本地空字段用导入值补齐。
fn merge_entry(local: &mut Entry, inc: Entry) {
    let inc_newer = inc.last_seen > local.last_seen;
    if inc.added != 0 && (local.added == 0 || inc.added < local.added) {
        local.added = inc.added;
    }
    local.last_seen = local.last_seen.max(inc.last_seen);
    local.encounters = local.encounters.max(inc.encounters);
    local.reviews = local.reviews.max(inc.reviews);
    local.echoes = local.echoes.max(inc.echoes);
    local.last_reviewed = local.last_reviewed.max(inc.last_reviewed);
    local.lapses = local.lapses.max(inc.lapses);
    local.stage = local.stage.max(inc.stage);
    if inc.mastered_at != 0 && (local.mastered_at == 0 || inc.mastered_at < local.mastered_at) {
        local.mastered_at = inc.mastered_at;
    }
    local.due = local.due.max(inc.due);
    if inc_newer && inc.interval_days > 0.0 {
        local.interval_days = inc.interval_days;
        local.ease = inc.ease;
    }
    if (inc_newer && !inc.definition.is_empty()) || local.definition.is_empty() {
        local.definition = inc.definition;
    }
    if (inc_newer && !inc.gloss.is_empty()) || local.gloss.is_empty() {
        local.gloss = inc.gloss;
    }
    if local.note.is_empty() {
        local.note = inc.note;
    }
    let mut tags = local.tags.clone();
    tags.extend(inc.tags);
    local.tags = normalize_tags(&tags);
    local.starred |= inc.starred;
    local.archived |= inc.archived;
    local.leech_suspended |= inc.leech_suspended;
    local.interval_setbacks = local.interval_setbacks.max(inc.interval_setbacks);
    if inc.leech_suspended && inc.last_forgot > local.last_forgot {
        local.last_forgot = inc.last_forgot;
        local.correct_streak = inc.correct_streak;
    }
    let mut seen: HashSet<(u64, String)> =
        local.sightings.iter().map(|s| (s.ts, s.sentence.clone())).collect();
    for s in inc.sightings {
        if seen.insert((s.ts, s.sentence.clone())) {
            local.sightings.push(s);
        }
    }
    local.sightings.sort_by_key(|s| s.ts);
    if local.sightings.len() > MAX_SIGHTINGS {
        let drop = local.sightings.len() - MAX_SIGHTINGS;
        local.sightings.drain(..drop);
    }
}

// Keep the broader lookup heuristic out of short CVC + er matches.
// As in helpers.js, big → bigger, but cater is not a form of cat.
fn cloze_forms(t: &str) -> Vec<String> {
    if t.ends_with('d') && !t.ends_with("ed") {
        return vec![t.to_string()];
    }
    if let Some(stem) = t.strip_suffix("er").or_else(|| t.strip_suffix("est")) {
        if let [first, vowel, last] = stem.as_bytes() {
            if first.is_ascii_lowercase() && !b"aeiou".contains(first)
                && b"aeiou".contains(vowel) && b"bcdfgklmnprstvz".contains(last)
            {
                return vec![t.to_string()];
            }
        }
    }
    if let Some(stem) = t.strip_suffix("'s") {
        return vec![t.to_string(), stem.to_string()];
    }
    let mut forms = candidates(t);
    if let Some(stem) = t.strip_suffix("ied").or_else(|| t.strip_suffix("ies")) {
        if stem.len() == 2 && stem.bytes().all(|c| c.is_ascii_alphabetic()) && !b"aeiou".contains(&stem.as_bytes()[1]) {
            forms.push(format!("{stem}y"));
        }
    }
    forms
}

fn cloze_key(s: &str) -> String {
    key(s).replace('’', "'")
}

/// Keep internal apostrophes and hyphens, but leave surrounding quotes
/// outside the UTF-8 ranges used by both kinds of cloze.
fn cloze_word_spans(sentence: &str) -> Vec<(usize, usize)> {
    let is_letter = |c: char| c.is_alphanumeric() || c == '_';
    let mut spans = Vec::new();
    let mut start = None;
    let mut chars = sentence.char_indices().peekable();
    while let Some((i, c)) = chars.next() {
        if is_letter(c) {
            start.get_or_insert(i);
        } else if !(matches!(c, '\'' | '’' | '-' | '‑') && chars.peek().is_some_and(|&(_, c)| is_letter(c))) {
            if let Some(begin) = start.take() {
                spans.push((begin, i));
            }
        }
    }
    if let Some(begin) = start {
        spans.push((begin, sentence.len()));
    }
    spans
}

/// UTF-8 byte ranges and whether each is an exact match, in sentence order.
fn cloze_matches(sentence: &str, word: &str) -> Vec<(usize, usize, bool)> {
    let target = cloze_key(word);
    let size = target.split_whitespace().count();
    if size == 0 {
        return Vec::new();
    }
    let spans = cloze_word_spans(sentence);
    let roots = cloze_forms(&target);
    let mut matches = Vec::new();
    for window in spans.windows(size) {
        let (a, b) = (window[0].0, window[size - 1].1);
        let surface = cloze_key(&sentence[a..b]);
        let exact = surface == target;
        if exact || (size == 1 && cloze_forms(&surface).iter().any(|form| roots.contains(form))) {
            matches.push((a, b, exact));
        }
    }
    matches
}

/// Anki 正面与回响一样，优先完整原词，单词的屈折形式仅作兜底。
fn cloze_blank(sentence: &str, word: &str) -> String {
    let matches = cloze_matches(sentence, word);
    match matches.iter().find(|m| m.2).or_else(|| matches.first()) {
        Some(&(a, b, _)) => format!("{}______{}", &sentence[..a], &sentence[b..]),
        None => sentence.to_string(),
    }
}

fn anki_tsv_entries<'a>(entries: impl IntoIterator<Item = &'a Entry>) -> Result<String, wordbook::Error> {
    let mut out = String::from(ANKI_HEADER);
    for e in entries {
        if e.word.trim().is_empty() {
            return Err(wordbook::Error::Export);
        }
        let example = e.sightings.iter().rev()
            .map(|s| s.sentence.trim())
            .find(|s| !s.is_empty())
            .unwrap_or_default();
        let back = [e.meaning(), example].into_iter()
            .filter(|part| !part.is_empty())
            .collect::<Vec<_>>()
            .join("\n");
        push_anki_row(&mut out, &e.word, &back, &e.tags);
    }
    Ok(out)
}

fn anki_option_default_true() -> bool {
    true
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnkiExportOptions {
    #[serde(default = "anki_option_default_true")]
    pub include_examples: bool,
    #[serde(default = "anki_option_default_true")]
    pub include_notes: bool,
    #[serde(default = "anki_option_default_true")]
    pub include_tags: bool,
}

impl Default for AnkiExportOptions {
    fn default() -> Self {
        Self {
            include_examples: true,
            include_notes: true,
            include_tags: true,
        }
    }
}

const ANKI_HEADER: &str = "#separator:tab\n#html:true\n#tags column:3\n#columns:Front\tBack\tTags\n";

fn push_anki_row(out: &mut String, front: &str, back: &str, tags: &[String]) {
    out.push_str(&tsv_cell(front));
    out.push('\t');
    out.push_str(&tsv_cell(back));
    out.push('\t');
    out.push_str(&anki_tags(tags));
    out.push('\n');
}

/// Only the line breaks we insert are HTML. A leading '#' would start an Anki
/// comment, and a leading quote could consume the next field or record.
fn tsv_cell(s: &str) -> String {
    let mut body = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '&' => body.push_str("&amp;"),
            '<' => body.push_str("&lt;"),
            '>' => body.push_str("&gt;"),
            '"' => body.push_str("&quot;"),
            // Keep literal Anki markup such as [sound:example.mp3] as text.
            '[' => body.push_str("&#91;"),
            '#' if body.is_empty() => body.push_str("&#35;"),
            '\r' if chars.peek() == Some(&'\n') => (),
            '\n' => body.push_str("<br>"),
            c if c.is_control() => body.push(' '),
            c => body.push(c),
        }
    }
    if body.trim_start().starts_with(['=', '+', '-', '@']) {
        body.insert(0, '\'');
    }
    body
}

/// The tags column is plain text. Anki separates tags with spaces.
fn anki_tags(tags: &[String]) -> String {
    let mut field = tags.iter()
        .map(|tag| tag.split_whitespace().collect::<Vec<_>>().join("_"))
        .filter(|tag| !tag.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
        .replace(|c: char| c.is_control() || matches!(c, '<' | '>' | '"'), "_");
    if field.starts_with(['=', '+', '-', '@']) {
        field.insert(0, '\'');
    }
    field
}

/// 备份文件名时间戳：YYYYMMDD-HHMMSS（UTC，不引入 chrono 依赖）
pub fn timestamp_utc(ts: u64) -> String {
    let (y, m, d) = civil_from_days((ts / DAY) as i64);
    let secs = ts % DAY;
    format!("{y:04}{m:02}{d:02}-{:02}{:02}{:02}", secs / 3600, (secs % 3600) / 60, secs % 60)
}

/// 全量备份：遇见本 + 历史 + 脱敏设置（settings_safe 绝不携带任何密钥）
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct BackupBundle {
    pub app: String,
    pub version: String,
    pub exported_at: u64,
    /// 备份包自身的数据模式版本：v0.8.5 起导出的备份带 1；
    /// v0.6.3/v0.6.4 及更早的备份缺省该字段（解析为 0，同样干净导入）
    pub schema_version: u32,
    pub lexicon: Vec<Entry>,
    pub history: Vec<crate::history::Record>,
    pub settings_safe: serde_json::Value,
}

/// 恢复备份的结果汇报
#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub lexicon_added: usize,
    pub lexicon_updated: usize,
    pub history_added: usize,
}

/// 备份导入的硬安全上限：原始 JSON ≤20MB、词条 ≤20,000、历史 ≤5,000。
/// 超限的备份整体拒绝（不动任何现有数据），防恶意/畸形文件撑爆内存或拖垮 UI。
pub const MAX_BACKUP_BYTES: usize = 20 * 1024 * 1024;
pub const MAX_IMPORT_ENTRIES: usize = 20_000;
pub const MAX_IMPORT_HISTORY: usize = 5_000;

/// 导入字段的字符数上限（含末尾省略处理）
const IMPORT_WORD_MAX: usize = 200;
const IMPORT_GLOSS_MAX: usize = 500;
const IMPORT_NOTE_MAX: usize = 500;
const IMPORT_DEF_MAX: usize = 8_000;
const IMPORT_SENTENCE_MAX: usize = 220;
const IMPORT_APP_MAX: usize = 100;
const IMPORT_SOURCE_MAX: usize = 4_000;
const IMPORT_RESULT_MAX: usize = 8_000;
const IMPORT_MODE_MAX: usize = 50;

/// 导入字符串字段安全收敛：剥掉控制字符（保留 \n\t）并按字符数截断，
/// 恶意/畸形备份里的超长字段不会变成内存炸弹或拖垮 UI。
fn clamp_text(s: &mut String, max_chars: usize) {
    if s.chars().any(|c| c.is_control() && !matches!(c, '\n' | '\t')) {
        *s = s
            .chars()
            .filter(|c| !c.is_control() || matches!(c, '\n' | '\t'))
            .collect();
    }
    if s.chars().count() > max_chars {
        *s = s.chars().take(max_chars).collect();
    }
}

/// 收敛单条导入词条的全部文本字段与遇见记录
fn clamp_imported_entry(e: &mut Entry) {
    clamp_text(&mut e.word, IMPORT_WORD_MAX);
    clamp_text(&mut e.gloss, IMPORT_GLOSS_MAX);
    clamp_text(&mut e.note, IMPORT_NOTE_MAX);
    clamp_text(&mut e.definition, IMPORT_DEF_MAX);
    e.tags = normalize_tags(&e.tags);
    e.sightings.truncate(MAX_SIGHTINGS);
    for s in &mut e.sightings {
        clamp_text(&mut s.sentence, IMPORT_SENTENCE_MAX);
        clamp_text(&mut s.app, IMPORT_APP_MAX);
    }
}

/// 收敛单条导入历史记录的全部文本字段
fn clamp_imported_record(r: &mut crate::history::Record) {
    clamp_text(&mut r.source, IMPORT_SOURCE_MAX);
    clamp_text(&mut r.result, IMPORT_RESULT_MAX);
    clamp_text(&mut r.mode, IMPORT_MODE_MAX);
    clamp_text(&mut r.app, IMPORT_APP_MAX);
}

/// 解析备份文件：超大文件 / 坏 JSON / 非 Glance 备份 / 超出条目数上限，
/// 全部干净报错，不碰任何现有数据
pub fn parse_backup(json: &str) -> Result<BackupBundle, String> {
    if json.len() > MAX_BACKUP_BYTES {
        return Err(format!(
            "备份文件太大（超过 {} MB），已拒绝导入",
            MAX_BACKUP_BYTES / 1024 / 1024
        ));
    }
    // A wordbook-only backup (or an arbitrary JSON object) must not become
    // an empty full restore through BackupBundle's legacy field defaults.
    let value: serde_json::Value =
        serde_json::from_str(json).map_err(|_| "invalidBackup".to_string())?;
    let has_lexicon = value.get("lexicon").is_some_and(|v| v.is_array());
    if value.get("format").is_some() {
        return Err("invalidBackup".into());
    }
    let mut b: BackupBundle = serde_json::from_value(value).map_err(|_| "invalidBackup".to_string())?;
    if b.schema_version > crate::storage::CURRENT_SCHEMA_VERSION {
        return Err("invalidBackup".into());
    }
    if !b.app.is_empty() && b.app != "Glance" {
        return Err("这不是 Glance 的备份文件".to_string());
    }
    if b.lexicon.len() > MAX_IMPORT_ENTRIES {
        return Err(format!(
            "备份包含 {} 条词条，超过上限 {MAX_IMPORT_ENTRIES}，已拒绝导入",
            b.lexicon.len()
        ));
    }
    if b.history.len() > MAX_IMPORT_HISTORY {
        return Err(format!(
            "备份包含 {} 条历史，超过上限 {MAX_IMPORT_HISTORY}，已拒绝导入",
            b.history.len()
        ));
    }
    if !has_lexicon {
        return Err("invalidBackup".into());
    }
    for e in &mut b.lexicon {
        clamp_imported_entry(e);
    }
    for r in &mut b.history {
        clamp_imported_record(r);
    }
    Ok(b)
}

/// 递归剥离设置里的所有密钥字段：api_key / *key / *secret / *token / *password
/// 一律删除；hotkey_* 这类名字只含 "key" 子串、不以 key 结尾的字段不受影响。
/// 备份文件永不允许携带密钥。
pub fn strip_secrets(v: &mut serde_json::Value) {
    match v {
        serde_json::Value::Object(m) => {
            let doomed: Vec<String> = m
                .keys()
                .filter(|k| {
                    let n = k.to_lowercase().replace(['_', '-', ' '], "");
                    n == "key"
                        || n.ends_with("key")
                        || n.contains("apikey")
                        || n.contains("secret")
                        || n.contains("token")
                        || n.contains("password")
                })
                .cloned()
                .collect();
            for k in doomed {
                m.remove(&k);
            }
            for val in m.values_mut() {
                strip_secrets(val);
            }
        }
        serde_json::Value::Array(a) => {
            for val in a.iter_mut() {
                strip_secrets(val);
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn lex() -> Lexicon {
        Lexicon { persist: false, ..Default::default() }
    }

    #[test]
    fn focus_snapshot_distinguishes_reuse_from_removal_and_replacement() {
        let mut book = lex();
        let first = book.focus_snapshot(None);
        assert_eq!(first.words, Some(vec![]));
        let unchanged = book.focus_snapshot(Some(first.revision));
        assert_eq!(
            serde_json::to_value(unchanged).unwrap(),
            serde_json::json!({"revision": first.revision, "due": 0})
        );
        book.add("River", "water", None, "").unwrap();
        let river = book.focus_snapshot(Some(first.revision));
        assert_eq!(river.words, Some(vec!["river".to_string()]));
        book.add_manual("RIVER", "edited", "", "").unwrap();
        book.remove("absent").unwrap();
        assert!(book.focus_snapshot(Some(river.revision)).words.is_none());

        let entry = Entry { word: "Stream".into(), due: 1, ..Entry::default() };
        book.import_entries(vec![entry], false);
        let stream = book.focus_snapshot(Some(river.revision));
        assert_eq!(stream.words, Some(vec!["stream".to_string()]));
        assert_eq!(stream.due, 1);
        book.remove("STREAM").unwrap();
        let empty = book.focus_snapshot(Some(stream.revision));
        assert_eq!(empty.words, Some(vec![]));
        assert_eq!(empty.due, 0);
    }

    #[test]
    fn repeat_queue_legacy_lapses_do_not_imply_a_streak_and_correct_grades_clear_it() {
        use ReviewFocus::Repeat;
        use ReviewGrade::*;
        let (_, path) = persisted_lex("repeats");
        std::fs::write(&path, r#"[{"word":"lake","lapses":8,"last_grade":"again","reviews":12}]"#).unwrap();
        let mut book = Lexicon::load_at(path.clone());
        assert!(book.focused_book(Repeat).is_empty());
        for grade in [Hard, Good, Easy] {
            book.review_grade("lake", Again).unwrap();
            assert!(book.focused_round(Repeat).cards.is_empty());
            book.review_grade("lake", Again).unwrap();
            book = Lexicon::load_at(path.clone());
            assert_eq!(book.focused_book(Repeat)[0].miss_streak, 2);
            let before = book.entries["lake"].clone();
            let check = book.focused_round(Repeat).cards.pop().unwrap().repeat.unwrap();
            assert!(check.early);
            let result = book.grade_repeat("lake", grade, check).unwrap();
            let after = &book.entries["lake"];
            assert_eq!((after.due, after.interval_days, after.ease, after.stage),
                (before.due, before.interval_days, before.ease, before.stage));
            assert_eq!(after.miss_streak, 0);
            assert!(book.focused_book(Repeat).is_empty());
            book.undo_grade("lake", &result.undo_id.unwrap()).unwrap();
            assert_eq!(Lexicon::load_at(path.clone()).entries["lake"], before);
            book.grade_focused(ReviewFocus::Wrong, "lake", grade).unwrap();
            assert_eq!(book.entries["lake"].miss_streak, 0);
        }
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn repeat_queue_order_cap_conflicts_and_due_schedule() {
        use ReviewFocus::Repeat;
        let mut book = lex();
        for i in 0..35 {
            let word = format!("word{i:02}");
            book.entries.insert(word.clone(), Entry {
                word, miss_streak: if i > 31 { 5 } else { 2 }, last_forgot: i,
                archived: i == 34, stage: if i == 33 { 8 } else { 1 },
                reviews: 5, interval_days: 4.0, ease: 2.5, ..Entry::default()
            });
        }
        let list = book.focused_book(Repeat);
        assert_eq!(list.len(), 33);
        let round = book.focused_round(Repeat);
        assert_eq!(round.cards.len(), 30);
        assert_eq!(round.cards[0].word, "word32");
        assert!(list.iter().zip(&round.cards).all(|(a,b)| a.word == b.word));
        let check = || RepeatCheck { misses: 5, reviews: 5, due: "0".into(), early: false };
        book.grade_repeat("word32", ReviewGrade::Again, check()).unwrap();
        assert_eq!(book.grade_repeat("word32", ReviewGrade::Again, check()).unwrap_err(), GradeError::Stale);
        let e = &book.entries["word32"];
        assert_eq!((e.miss_streak, e.interval_days, e.ease), (6, 1.0, 2.3));
        assert!(e.due > now());
        let early = RepeatCheck::at(e, now());
        book.entries.get_mut("word32").unwrap().archived = true;
        assert_eq!(book.grade_repeat("word32", ReviewGrade::Good, early).unwrap_err(), GradeError::Stale);
    }

    #[test]
    fn repeat_queue_failed_save_keeps_schedule_streak_and_progress() {
        let (mut book, path) = persisted_lex("repeat-failure");
        book.entries.insert("lake".into(), Entry { word: "lake".into(), ..Entry::default() });
        for _ in 0..2 { book.review_grade("lake", ReviewGrade::Again).unwrap(); }
        let original = book.entries["lake"].clone();
        book.path = path.join("bad.json");
        let check = RepeatCheck::at(&original, now());
        assert_eq!(book.grade_repeat("lake", ReviewGrade::Good, check).unwrap_err(), GradeError::Save);
        assert_eq!(book.entries["lake"], original);
        assert_eq!(book.echo_stats().today_reviewed, 2);
        assert_eq!(Lexicon::load_at(path.clone()).entries["lake"], original);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn wrong_book_sorts_recent_forgetting_and_clears_after_three_correct_ratings() {
        let mut book = lex();
        let t = now();
        let mut older = entry("older", "old", "older\nmeaning");
        older.lapses = 2;
        older.last_forgot = t.saturating_sub(100);
        older.last_grade = "again".into();
        let mut newer = entry("newer", "new", "newer\nmeaning");
        newer.lapses = 1;
        newer.last_forgot = t.saturating_sub(10);
        newer.last_grade = "again".into();
        book.entries.insert("older".into(), older);
        book.entries.insert("newer".into(), newer);

        let list = book.focused_book(ReviewFocus::Wrong);
        assert_eq!(list.iter().map(|item| item.word.as_str()).collect::<Vec<_>>(), ["newer", "older"]);
        assert_eq!(list[0].forgot_count, 1);
        assert_eq!(list[0].last_grade, "again");
        let round = book.focused_round(ReviewFocus::Wrong);
        assert_eq!(round.cards.iter().map(|card| card.word.as_str()).collect::<Vec<_>>(), ["newer", "older"]);

        book.grade_focused(ReviewFocus::Wrong, "newer", ReviewGrade::Good).unwrap();
        assert_eq!(book.focused_book(ReviewFocus::Wrong)[0].correct_streak, 1);
        book.grade_focused(ReviewFocus::Wrong, "newer", ReviewGrade::Easy).unwrap();
        assert_eq!(book.focused_book(ReviewFocus::Wrong)[0].correct_streak, 2);
        book.grade_focused(ReviewFocus::Wrong, "newer", ReviewGrade::Good).unwrap();
        assert!(book.focused_book(ReviewFocus::Wrong).iter().all(|item| item.word != "newer"));
        let cleared = book.test_entry("newer").unwrap();
        assert_eq!(cleared.last_forgot, 0);
        assert_eq!(cleared.correct_streak, 0);
        assert_eq!(cleared.last_grade, "good");
        assert_eq!(cleared.lapses, 1);

        let before = book.test_entry("older").unwrap().lapses;
        book.grade_focused(ReviewFocus::Wrong, "older", ReviewGrade::Again).unwrap();
        let retried = book.test_entry("older").unwrap();
        assert_eq!(retried.lapses, before + 1);
        assert_eq!(retried.correct_streak, 0);
        assert_eq!(retried.last_grade, "again");
        assert!(retried.last_forgot >= t);
    }

    #[test]
    fn stubborn_book_uses_lifetime_lapses_including_cleared_words_and_excludes_inactive_words() {
        use ReviewFocus::Stubborn;
        let mut book = lex();
        assert!(book.focused_book(Stubborn).is_empty());
        assert!(book.focused_round(Stubborn).cards.is_empty());

        for (word, lapses, last_forgot) in [
            ("twice", 2, 500),
            ("bravo", 3, 400),
            ("alpha", 3, 0),
            ("often", 7, 100),
            ("archived", 9, 600),
            ("mastered", 8, 700),
        ] {
            let mut e = entry(word, "meaning", "definition");
            e.due = now() + DAY;
            e.lapses = lapses;
            e.last_forgot = last_forgot;
            e.archived = word == "archived";
            if word == "mastered" {
                e.stage = INTERVALS.len() as u8;
            }
            book.entries.insert(word.into(), e);
        }

        let list = book.focused_book(Stubborn);
        assert_eq!(
            list.iter().map(|e| (e.word.as_str(), e.forgot_count)).collect::<Vec<_>>(),
            [("often", 7), ("alpha", 3), ("bravo", 3)]
        );
        let round = book.focused_round(Stubborn);
        assert_eq!(round.cards.iter().map(|e| e.word.as_str()).collect::<Vec<_>>(), ["often", "alpha", "bravo"]);
        for word in ["twice", "archived", "mastered", "missing"] {
            assert!(matches!(book.grade_focused(Stubborn, word, ReviewGrade::Again), Err(GradeError::Stale)));
        }
        assert_eq!(book.entries["twice"].lapses, 2);
        assert!(matches!(book.grade_due("alpha", ReviewGrade::Good), Err(GradeError::Stale)));
        assert!(matches!(
            book.grade_focused(ReviewFocus::Wrong, "alpha", ReviewGrade::Good),
            Err(GradeError::Stale)
        ));
        assert_eq!(book.grade_focused(Stubborn, "alpha", ReviewGrade::Good).unwrap().today_reviewed, 1);
        assert_eq!(book.entries["alpha"].lapses, 3);
        book.entries.get_mut("bravo").unwrap().archived = true;
        assert!(matches!(book.grade_focused(Stubborn, "bravo", ReviewGrade::Again), Err(GradeError::Stale)));
    }

    #[test]
    fn stubborn_threshold_counts_only_again_and_survives_three_correct_ratings() {
        use ReviewFocus::{Stubborn, Wrong};
        use ReviewGrade::{Again, Good, Hard};
        let mut book = lex();
        book.entries.insert("river".into(), entry("river", "", ""));
        for grade in [Again, Hard, Again] {
            book.review_grade("river", grade).unwrap();
        }
        assert_eq!(book.focused_book(Wrong)[0].forgot_count, 2);
        assert!(book.focused_book(Stubborn).is_empty());
        book.grade_focused(Wrong, "river", Again).unwrap();
        assert_eq!(book.focused_book(Stubborn)[0].forgot_count, 3);
        for _ in 0..3 {
            book.grade_focused(Stubborn, "river", Good).unwrap();
        }
        assert!(book.focused_book(Wrong).is_empty());
        assert_eq!(book.focused_book(Stubborn)[0].last_forgot, 0);
        assert_eq!(book.focused_round(Stubborn).cards[0].word, "river");
        book.grade_focused(Stubborn, "river", Again).unwrap();
        assert_eq!(book.focused_book(Stubborn)[0].forgot_count, 4);
        assert_eq!(book.focused_book(Wrong)[0].forgot_count, 4);
    }

    #[test]
    fn stubborn_round_limits_cards_after_ranking_the_full_list() {
        let mut book = lex();
        for i in 0..35 {
            let word = format!("term{i:02}");
            let mut e = entry(&word, "", "");
            e.lapses = i + 3;
            book.entries.insert(word, e);
        }
        let list = book.focused_book(ReviewFocus::Stubborn);
        let round = book.focused_round(ReviewFocus::Stubborn);
        assert_eq!(list.len(), 35);
        assert_eq!(round.cards.len(), 30);
        assert_eq!(round.cards[0].word, "term34");
        assert_eq!(round.cards[29].word, "term05");
        assert!(round.cards.iter().zip(&list).all(|(card, item)| card.word == item.word));
    }

    #[test]
    fn focus_count_expires_on_ties_and_clock_rollback() {
        let mut book = lex();
        for (word, due, archived, stage) in [
            ("one", 10, false, 0), ("two", 10, false, 0), ("later", 40, false, 0),
            ("archived", 15, true, 0), ("done", 12, false, 99), ("last", u64::MAX, false, 0),
        ] {
            book.entries.insert(word.into(), Entry { due, archived, stage, ..Entry::default() });
        }
        for (t, expected) in [
            (9, 0), (10, 2), (11, 2), (39, 2), (40, 3), (9, 0), (11, 2),
            (u64::MAX - 1, 3), (u64::MAX, 4), (0, 0),
        ] {
            assert_eq!(book.due_count_at(t), expected, "at {t}");
        }
    }

    #[test]
    fn focus_refreshes_schedules_independently_of_words() {
        let mut book = lex();
        book.add_manual("River", "", "", "").unwrap();
        book.test_reschedule("river", 1, 1);
        let first = book.focus_snapshot(None);
        assert_eq!(first.due, 1);
        let revision = Some(first.revision);
        book.toggle_archive("river").unwrap();
        assert_eq!(book.focus_snapshot(revision).due, 0);
        book.toggle_archive("river").unwrap();
        assert_eq!(book.focus_snapshot(revision).due, 1);
        assert!(book.scan("A river.", "")[0].echoed);
        assert_eq!(book.focus_snapshot(revision).due, 0);
        book.test_reschedule("river", 1, 1);
        assert_eq!(book.focus_snapshot(revision).due, 1);
        book.grade_due("river", ReviewGrade::Good).unwrap();
        let graded = book.focus_snapshot(revision);
        assert_eq!(graded.due, 0);
        assert!(graded.words.is_none());
        wordbook::Batch::decode("word,meaning\ntake off,fly").unwrap().apply(&mut book).unwrap();
        assert_eq!(book.focus_snapshot(revision).words.unwrap().len(), 2);
    }

    /// 落盘版遇见本：path 指到临时文件，persist=true，可观察真实写盘
    fn persisted_lex(name: &str) -> (Lexicon, PathBuf) {
        static N: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let p = std::env::temp_dir().join(format!(
            "glance-lex-test-{}-{}-{name}.json",
            std::process::id(),
            N.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        ));
        let _ = std::fs::remove_file(&p);
        (Lexicon { path: p.clone(), persist: true, ..Default::default() }, p)
    }
    #[test]
    fn vocabulary_stats_partition_the_full_book_and_count_utc_calendar_days() {
        let mut book = lex();
        let midnight = 100 * DAY;
        let t = midnight + 60;
        for (word, added, due) in [
            ("mastered", t, 0),
            ("archived", midnight, 0),
            ("ready", midnight - 6 * DAY, t),
            ("later", midnight - 6 * DAY - 1, t + 1),
            ("reviewed", midnight - 29 * DAY, t - 1),
            ("new", midnight - 29 * DAY - 1, t + DAY),
            ("future", t + 1, t + DAY),
        ] {
            book.entries.insert(word.into(), Entry {
                word: word.into(),
                added,
                due,
                stage: if word == "mastered" { 8 } else { 0 },
                mastered_at: if word == "mastered" { midnight + 1 } else { 0 },
                archived: word == "archived",
                reviews: if word == "reviewed" { 12 } else { 0 },
                last_seen: t,
                ..Default::default()
            });
        }
        for (age, n) in [(0, 3), (6, 5), (7, 7), (29, 11), (30, 13)] {
            book.daily_counts.insert(day_key(midnight - age * DAY), n);
        }
        book.daily_counts.insert(day_key(midnight + DAY), 17);
        book.daily_counts.insert("invalid".into(), 19);
        let s = book.vocabulary_stats_at(t);
        assert_eq!((s.total, s.mastered, s.learning, s.due, s.archived), (7, 1, 3, 2, 1));
        assert_eq!(s.due, book.today_queue_at(t).ready_count);
        assert_eq!((s.today.added, s.last_7.added, s.last_30.added), (2, 3, 5));
        assert_eq!((s.today.reviewed, s.last_7.reviewed, s.last_30.reviewed), (3, 8, 26));
        assert_eq!(s.activity_trend.len(), 30);
        for (activity, heat) in s.activity_trend.iter().zip(&s.review_heatmap) {
            assert_eq!((&activity.date, activity.reviewed), (&heat.date, u64::from(heat.reviewed)));
        }
        assert_eq!(s.activity_trend[29].date, day_key(midnight));
        assert_eq!((s.activity_trend[29].added, s.activity_trend[29].mastered, s.activity_trend[29].reviewed), (2, 1, 3));
        assert_eq!((s.activity_trend[23].added, s.activity_trend[23].mastered, s.activity_trend[23].reviewed), (1, 0, 5));
        let later = book.vocabulary_stats_at(t + 1);
        assert_eq!((later.learning, later.due, later.today.added), (2, 3, 3));
    }

    #[test]
    fn vocabulary_stats_forecast_rolls_over_at_utc_midnight_and_carries_overdue_words() {
        let mut book = lex();
        let start = day_num("2026-12-31").unwrap() as u64 * DAY;
        let t = start + DAY - 2;
        for (word, due) in [
            ("legacy", 0),
            ("overdue", start - 1),
            ("now", t),
            ("later", t + 1),
            ("tomorrow", start + DAY),
            ("middle", start + 3 * DAY),
            ("seventh", start + 6 * DAY),
            ("last second", start + 7 * DAY - 1),
            ("eighth", start + 7 * DAY),
            ("last calendar second", start + 14 * DAY - 1),
            ("outside", start + 14 * DAY),
        ] {
            book.entries.insert(word.into(), Entry {
                word: word.into(),
                due,
                ..Default::default()
            });
        }
        let stats = book.vocabulary_stats_at(t);
        assert_eq!(stats.due, 3);
        assert_eq!(stats.forecast[0].due, book.today_queue_at(t).items.len());
        assert_eq!(
            stats.forecast.each_ref().map(|day| day.due),
            [4, 1, 0, 1, 0, 0, 2, 1, 0, 0, 0, 0, 0, 1]
        );
        let payload = serde_json::to_value(&stats).unwrap();
        assert_eq!(payload["due"], 3);
        assert_eq!(payload["forecast"][0], serde_json::json!({"date": "2026-12-31", "due": 4}));
        assert_eq!(payload["forecast"][6]["date"], "2027-01-06");
        assert_eq!(payload["forecast"][13], serde_json::json!({"date": "2027-01-13", "due": 1}));

        let next = book.vocabulary_stats_at(start + DAY);
        assert_eq!(next.due, 5);
        assert_eq!(next.forecast[0].date, "2027-01-01");
        assert_eq!(next.forecast[6].date, "2027-01-07");
        assert_eq!(next.forecast[13].date, "2027-01-14");
        assert_eq!(
            next.forecast.map(|day| day.due),
            [5, 0, 1, 0, 0, 2, 1, 0, 0, 0, 0, 0, 1, 1]
        );
    }

    #[test]
    fn vocabulary_stats_forecast_excludes_archived_mastered_and_distant_words() {
        let mut book = lex();
        let start = 100 * DAY;
        for (word, due) in [
            ("archived", start - 1),
            ("mastered", start + DAY),
            ("later", start + 14 * DAY),
            ("distant", u64::MAX),
        ] {
            book.entries.insert(word.into(), Entry {
                word: word.into(),
                archived: word == "archived",
                stage: if word == "mastered" { INTERVALS.len() as u8 } else { 0 },
                due,
                ..Default::default()
            });
        }
        let stats = book.vocabulary_stats_at(start + 1);
        assert_eq!((stats.total, stats.due, stats.learning), (4, 0, 2));
        assert_eq!(stats.forecast.map(|day| day.due), [0; 14]);
    }

    #[test]
    fn vocabulary_stats_keep_review_history_with_an_empty_book() {
        let mut book = lex();
        let empty = book.vocabulary_stats_at(0);
        assert_eq!((empty.total, empty.last_30.added, empty.last_30.reviewed), (0, 0, 0));
        assert_eq!(empty.forecast[0].date, "1970-01-01");
        assert_eq!(empty.forecast[6].date, "1970-01-07");
        assert_eq!(empty.forecast[13].date, "1970-01-14");
        assert_eq!(empty.forecast.map(|day| day.due), [0; 14]);
        assert_eq!((empty.best_streak, empty.current_streak), (0, 0));
        assert_eq!(empty.review_heatmap[0].date, "1969-12-03");
        assert_eq!(empty.review_heatmap[29].date, "1970-01-01");
        assert_eq!(empty.review_heatmap.map(|day| day.reviewed), [0; 30]);
        book.daily_counts.insert(day_key(0), u32::MAX);
        book.daily_counts.insert(day_key(DAY), 2);
        let stats = book.vocabulary_stats_at(DAY);
        assert_eq!(stats.today.reviewed, 2);
        assert_eq!(stats.last_7.reviewed, u64::from(u32::MAX) + 2);
        assert_eq!(stats.last_7.reviewed, stats.last_30.reviewed);
        assert_eq!(stats.review_heatmap[28].reviewed, u32::MAX);
        assert_eq!(stats.review_heatmap[29].reviewed, 2);
        assert_eq!(stats.recent_reviews[0].date, "1969-12-27");
        assert_eq!(stats.recent_reviews.map(|d| d.reviewed), [0, 0, 0, 0, 0, u32::MAX, 2]);
    }

    #[test]
    fn vocabulary_stats_heatmap_rolls_across_leap_day_and_excludes_outside_dates() {
        let mut book = lex();
        let t = day_num("2024-03-01").unwrap() as u64 * DAY;
        for (date, n) in [
            ("2024-01-31", 90), ("2024-02-01", 15), ("2024-02-28", 4),
            ("2024-02-29", 30), ("2024-02-30", 20), ("2024-03-02", 55),
        ] {
            book.daily_counts.insert(date.into(), n);
        }
        let stats = book.vocabulary_stats_at(t);
        assert_eq!((stats.last_30.reviewed, stats.last_7.reviewed), (49, 34));
        assert_eq!((stats.current_streak, stats.best_streak), (2, 2));
        for (i, day) in stats.review_heatmap.iter().enumerate() {
            assert_eq!(day.date, day_key(t - (29 - i as u64) * DAY));
            assert_eq!(day.reviewed, match i { 0 => 15, 27 => 4, 28 => 30, _ => 0 });
        }
        let tomorrow = book.vocabulary_stats_at(t + DAY);
        assert_eq!(tomorrow.review_heatmap[0].date, "2024-02-02");
        assert_eq!((tomorrow.last_30.reviewed, tomorrow.best_streak), (89, 2));
    }

    #[test]
    fn vocabulary_stats_recovers_an_older_run_without_writing_or_guessing_dates() {
        let (_, path) = persisted_lex("heatmap-legacy");
        let raw = r#"{"schema_version":1,"entries":[],"daily_counts":{
            "2024-02-27":1,"2024-02-28":4,"2024-02-29":9,"2024-03-01":2,
            "2024-03-02":0,"2024-03-03":1,"2024-04-14":1,"invalid":3,
            "2024-5-1":9,"2024-05-02":1,"2024-05-03":1,"2024-05-04":1,
            "2024-05-05":1,"2024-05-06":1}}"#;
        std::fs::write(&path, raw).unwrap();
        let book = Lexicon::load_at(path.clone());
        let t = day_num("2024-04-15").unwrap() as u64 * DAY;
        let stats = book.vocabulary_stats_at(t);
        assert_eq!((stats.best_streak, stats.current_streak, stats.last_30.reviewed), (4, 1, 1));
        assert_eq!(stats.review_heatmap[29].reviewed, 0);
        let missed = book.vocabulary_stats_at(t + DAY);
        assert_eq!((missed.best_streak, missed.current_streak), (4, 0));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), raw);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn vocabulary_stats_daily_goal_counts_saved_ratings_across_utc_midnight() {
        let mut book = lex();
        let midnight = day_num("2027-01-01").unwrap() as u64 * DAY;
        book.set_goal(20).unwrap();
        for (age, n) in [(7, 2), (6, 20), (4, 21), (2, 1), (1, 3)] {
            for _ in 0..n {
                book.record_review_at(midnight - age * DAY);
            }
        }
        book.daily_counts.insert("invalid".into(), 100);
        book.daily_counts.insert(day_key(midnight + 5 * DAY), 100);
        let before = book.vocabulary_stats_at(midnight - 1);
        assert_eq!((before.today.reviewed, before.current_streak), (3, 2));
        let today = book.vocabulary_stats_at(midnight);
        assert_eq!((today.daily_goal, today.today.reviewed, today.current_streak), (20, 0, 2));
        assert_eq!((today.last_7.reviewed, today.last_30.reviewed), (45, 47));
        assert_eq!(today.review_heatmap[0].date, "2026-12-03");
        assert_eq!(today.review_heatmap[29].date, "2027-01-01");
        assert_eq!(today.review_heatmap[22].reviewed, 2);
        assert_eq!(today.best_streak, 2);
        assert_eq!(today.recent_reviews[0].date, "2026-12-26");
        assert_eq!(today.recent_reviews[6].date, "2027-01-01");
        assert_eq!(today.recent_reviews.map(|d| d.reviewed), [20, 0, 21, 0, 1, 3, 0]);
        assert_eq!(book.vocabulary_stats_at(midnight + DAY).current_streak, 0);

        let undo = book.record_review_at(midnight);
        let rated = book.vocabulary_stats_at(midnight);
        assert_eq!((rated.current_streak, rated.best_streak, rated.review_heatmap[29].reviewed), (3, 3, 1));
        book.undo_review_day(undo);
        let restored = book.vocabulary_stats_at(midnight);
        assert_eq!((restored.recent_reviews[6].reviewed, restored.current_streak), (0, 2));
        assert_eq!((restored.review_heatmap[29].reviewed, restored.best_streak), (0, 2));
        book.record_review_at(midnight + DAY);
        assert_eq!(book.vocabulary_stats_at(midnight + DAY).current_streak, 1);
    }

    #[test]
    fn mastered_book_matches_vocabulary_stats_and_stays_out_of_the_queue() {
        let sample: serde_json::Value =
            serde_json::from_str(include_str!("../../tests/fixtures/mastered.json")).unwrap();
        let t = sample["as_of"].as_u64().unwrap();
        let entries: Vec<Entry> = serde_json::from_value(sample["entries"].clone()).unwrap();
        let mut book = lex();
        for e in entries {
            book.entries.insert(key(&e.word), e);
        }

        let stats = book.vocabulary_stats_at(t);
        assert_eq!(stats.mastered, sample["stats"]["mastered"].as_u64().unwrap() as usize);
        assert_eq!(stats.archived, 1);
        let plan = book.today_queue_at(t);
        assert_eq!(plan.items.len(), 1);
        assert_eq!(plan.items[0].word, "almost");
    }

    #[test]
    fn tag_review_stats_and_cards_match_the_shared_ui_fixture() {
        let sample: serde_json::Value =
            serde_json::from_str(include_str!("../../tests/fixtures/tag-review.json")).unwrap();
        let t = sample["as_of"].as_u64().unwrap();
        let mut book = lex();
        assert!(book.vocabulary_stats_at(t).tags.is_empty());
        let entries: Vec<Entry> = serde_json::from_value(sample["entries"].clone()).unwrap();
        for e in entries {
            book.entries.insert(key(&e.word), e);
        }
        let stats = book.vocabulary_stats_at(t);
        assert_eq!(serde_json::to_value(&stats.tags).unwrap(), sample["tags"]);
        assert_eq!(
            serde_json::to_value(&stats.untagged).unwrap(),
            sample["untagged"]
        );
        for (tag, counts) in &stats.tags {
            let plan = book.queue_at(t, Some(tag));
            assert_eq!(plan.ready_count, counts.due);
            let words: Vec<_> = plan.round.cards.iter().map(|c| &c.word).collect();
            assert_eq!(serde_json::to_value(words).unwrap(), sample["cards"][tag]);
        }
        let water = book.queue_at(t, Some("water"));
        assert_eq!(water.next_due, Some(t + 60));
        assert_eq!(water.items.len(), 2);
        assert_eq!(water.items[1].word, "tide");
        assert_eq!(book.queue_at(t + 60, Some("water")).ready_count, 2);
        let untagged = book.queue_at(t, Some(" "));
        assert_eq!(untagged.ready_count, sample["untagged"]["due"].as_u64().unwrap() as usize);
        assert_eq!(untagged.items.len(), 2);
        for tag in ["", "wat", "missing"] {
            let plan = book.queue_at(t, Some(tag));
            assert!(plan.items.is_empty() && plan.round.cards.is_empty());
            assert_eq!(plan.next_due, None);
        }
    }

    #[test]
    fn flashcards_resolve_every_page_and_refuse_stale_or_unfiltered_lists() {
        let mut book = lex();
        let t = now() / DAY * DAY + 60;
        for n in 0..34 {
            let word = format!("word{n:02}");
            book.entries.insert(word.clone(), Entry {
                word,
                tags: vec![if n == 33 { "other" } else { "deck" }.into()],
                due: if n == 32 { t + 60 } else { t },
                definition: format!("definition{n}"),
                ..Entry::default()
            });
        }
        let tag = Some("deck");
        let plan = book.queue_at(t, tag);
        assert_eq!((plan.items.len(), plan.ready_count, plan.round.cards.len()), (33, 32, 30));
        let due: Vec<_> = plan.items.iter().map(|item| item.due).collect();
        let words: Vec<_> = plan.items.into_iter().map(|item| item.word).collect();
        let meanings = book.queue_meanings(&words, &due, t, tag).unwrap();
        assert_eq!(meanings.len(), 33);
        assert_eq!(meanings[32], "definition32");
        let entries = book.queue_export_entries(&words, t, tag).unwrap();
        assert_eq!(entries.len(), 33);
        assert_eq!(entries[32].definition, "definition32");
        assert!(book.queue_export_entries(&[], t, tag).is_err());
        assert!(book.queue_export_entries(&words, t - DAY, tag).is_err());
        assert!(book.queue_export_entries(&words, t, None).is_err());
        assert!(book.queue_export_entries(&words[..30], t, tag).is_err());
        book.entries.get_mut("word01").unwrap().archived = true;
        assert!(book.queue_export_entries(&words, t, tag).is_err());
    }

    #[test]
    fn queue_meanings_match_the_filtered_snapshot_and_reject_rescheduled_words() {
        let mut book = lex();
        let today = now() / DAY * DAY;
        let t = today + 60;
        for (word, due) in [
            ("old", today - 1), ("later", today + DAY - 1), ("tomorrow", today + DAY),
            ("archived", t), ("mastered", t), ("other", t),
        ] {
            book.entries.insert(word.into(), Entry {
                word: word.into(),
                due,
                tags: vec![if word == "other" { "other" } else { "deck" }.into()],
                archived: word == "archived",
                stage: if word == "mastered" { INTERVALS.len() as u8 } else { 0 },
                gloss: if word == "old" { " short " } else { " " }.into(),
                definition: format!(" {word} definition "),
                note: "private note".into(),
                ..Entry::default()
            });
        }
        let words = ["old".into(), "later".into()];
        let due = [today - 1, today + DAY - 1];
        let tag = Some("deck");
        assert_eq!(book.queue_meanings(&words, &due, t, tag).unwrap(), ["short", "later definition"]);
        assert!(book.queue_meanings(&[], &[], t, tag).is_err());
        assert!(book.queue_meanings(&words, &due[..1], t, tag).is_err());
        assert!(book.queue_meanings(&words, &due, t - DAY, tag).is_err());
        assert!(book.queue_meanings(&words, &due, t, None).is_err());
        book.entries.get_mut("old").unwrap().due -= 1;
        assert!(book.queue_meanings(&words, &due, t, tag).is_err());
    }

    #[test]
    fn queue_anki_tsv_escapes_all_columns_and_keeps_examples_on_the_back() {
        let mut book = lex();
        let today = now() / DAY * DAY;
        let t = today + 60;
        let words = ["#a\tb\nc".to_string(), "later".to_string()];
        let due = [today - 1, today + DAY - 1];
        book.entries.insert(key(&words[0]), Entry {
            word: words[0].clone(),
            due: due[0],
            gloss: " short\t<&>\r\n\"gloss\" ".into(),
            definition: "unused definition".into(),
            sightings: ["older example", " A\tline\n[sound:demo.mp3] ", " "].into_iter()
                .map(|s| Sighting { sentence: s.into(), app: "ExampleApp".into(), ts: t })
                .collect(),
            tags: vec!["hot\tdrink".into(), "line\nbreak".into(), "茶".into()],
            note: "unused note".into(),
            ..Entry::default()
        });
        book.entries.insert(key(&words[1]), Entry {
            word: words[1].clone(),
            due: due[1],
            gloss: " ".into(),
            definition: " fallback ".into(),
            ..Entry::default()
        });
        for word in ["archived", "mastered", "tomorrow"] {
            book.entries.insert(key(word), Entry {
                word: word.into(),
                due: if word == "tomorrow" { today + DAY } else { t },
                archived: word == "archived",
                stage: if word == "mastered" { INTERVALS.len() as u8 } else { 0 },
                ..Entry::default()
            });
        }

        let text = book.queue_anki_tsv(&words, &due, t).unwrap();
        assert_eq!(text, concat!(
            "#separator:tab\n#html:true\n#tags column:3\n#columns:Front\tBack\tTags\n",
            "&#35;a b<br>c\tshort &lt;&amp;&gt;<br>&quot;gloss&quot;<br>",
            "A line<br>&#91;sound:demo.mp3]\thot_drink line_break 茶\n",
            "later\tfallback\t\n",
        ));
        assert_eq!(book.queue_meanings(&words, &due, t, None).unwrap()[1], "fallback");
    }

    #[test]
    fn queue_anki_tsv_rejects_empty_partial_reordered_and_rescheduled_snapshots() {
        let mut book = lex();
        let t = now();
        assert_eq!(book.queue_anki_tsv(&[], &[], t).unwrap_err(), wordbook::Error::Empty);
        let words = ["first".to_string(), "second".to_string()];
        let due = [t - 10, t];
        for (word, due) in words.iter().zip(due) {
            book.entries.insert(key(word), Entry {
                word: word.clone(), due, ..Entry::default()
            });
        }
        assert!(book.queue_anki_tsv(&words[..1], &due[..1], t).is_err());
        assert!(book.queue_anki_tsv(&words, &due[..1], t).is_err());
        assert!(book.queue_anki_tsv(&words, &due, t - DAY).is_err());
        let mut reversed = words.clone();
        reversed.reverse();
        assert!(book.queue_anki_tsv(&reversed, &[t, t - 10], t).is_err());
        assert!(book.queue_anki_tsv(&words, &due, t).unwrap().ends_with("first\t\t\nsecond\t\t\n"));
        book.entries.get_mut("first").unwrap().due -= 1;
        assert!(book.queue_anki_tsv(&words, &due, t).is_err());
    }

    #[test]
    fn upcoming_anki_tsv_uses_local_boundaries_and_the_shared_three_column_encoder() {
        let mut book = lex();
        // Seven Denver dates starting on the spring clock change.
        let start = 1_772_953_200;
        let end = start + 7 * DAY - 3600;
        for (word, due) in [
            ("overdue", start - 2 * DAY), ("today", start - 1), ("#first", start),
            ("archived", start), ("mastered", start), ("second", start + 1),
            ("last", end - 1), ("eighth", end),
        ] {
            book.entries.insert(key(word), Entry {
                word: word.into(), due, archived: word == "archived",
                stage: if word == "mastered" { INTERVALS.len() as u8 } else { 0 },
                definition: "fallback".into(), ..Entry::default()
            });
        }
        let first = book.entries.get_mut(&key("#first")).unwrap();
        first.gloss = "a\t<&>\r\nline".into();
        first.tags = vec!["two words".into(), "茶".into()];
        first.sightings = ["old", "Example.", " "].into_iter()
            .map(|s| Sighting { sentence: s.into(), app: "Test".into(), ts: start })
            .collect();
        let mut items: Vec<_> = book.upcoming_entries(start, end)
            .map(|e| (e.word.clone(), e.due)).collect();
        items.sort_by_key(|item| item.1);
        let (words, due): (Vec<_>, Vec<_>) = items.into_iter().unzip();
        assert_eq!(words, ["#first", "second", "last"]);
        assert_eq!(due, [start, start + 1, end - 1]);
        let text = book.upcoming_anki_tsv(&words, &due, start, end).unwrap();
        assert_eq!(text, format!(
            "{ANKI_HEADER}&#35;first\ta &lt;&amp;&gt;<br>line<br>Example.\ttwo_words 茶\nsecond\tfallback\t\nlast\tfallback\t\n"
        ));
    }

    #[test]
    fn upcoming_anki_tsv_verifies_the_entire_snapshot_including_new_and_rescheduled_words() {
        let mut book = lex();
        let start = 100 * DAY;
        let end = start + 7 * DAY + 3600;
        assert!(matches!(book.upcoming_anki_tsv(&[], &[], start, end), Err(wordbook::Error::Empty)));
        let words = ["first".to_string(), "last".to_string()];
        let due = [start, end - 1];
        for (word, date) in words.iter().zip(due) {
            book.entries.insert(key(word), Entry {
                word: word.clone(), due: date, ..Entry::default()
            });
        }
        assert!(book.upcoming_anki_tsv(&words, &due, start, end).is_ok());
        assert!(book.upcoming_anki_tsv(&words[..1], &due[..1], start, end).is_err());
        assert!(book.upcoming_anki_tsv(&words, &due[..1], start, end).is_err());
        assert!(book.upcoming_anki_tsv(&words, &due, start + 1, end).is_err());
        assert!(book.upcoming_anki_tsv(&["last".into(), "first".into()], &[due[1], due[0]], start, end).is_err());
        assert!(book.upcoming_anki_tsv(&["first".into(), "first".into()], &[start, start], start, end).is_err());
        book.entries.get_mut("first").unwrap().due += 1;
        assert!(book.upcoming_anki_tsv(&words, &due, start, end).is_err());
        book.entries.get_mut("first").unwrap().due = start;
        book.entries.insert("extra".into(), Entry {
            word: "extra".into(), due: start, ..Entry::default()
        });
        assert!(book.upcoming_anki_tsv(&words, &due, start, end).is_err());
        // Same count, different membership.
        book.entries.get_mut("first").unwrap().archived = true;
        assert!(book.upcoming_anki_tsv(&words, &due, start, end).is_err());
        book.entries.get_mut("first").unwrap().archived = false;
        book.entries.get_mut("first").unwrap().stage = INTERVALS.len() as u8;
        assert!(book.upcoming_anki_tsv(&words, &due, start, end).is_err());
    }

    #[test]
    fn overdue_anki_tsv_sorts_active_words_by_due_second_after_verification() {
        let mut book = lex();
        let before = now() / DAY * DAY + 6 * 3600;
        let t = before + 3600;
        // The longer interval puts the earlier word behind both other words in the queue.
        let words = ["late".to_string(), "midnight".to_string(), "#early".to_string()];
        let due = [before - 1, before, before - 2];
        book.entries.insert("late".into(), Entry {
            word: "late".into(), due: due[0], definition: "fallback".into(), ..Entry::default()
        });
        book.entries.insert("midnight".into(), Entry {
            word: "midnight".into(), due: due[1], ..Entry::default()
        });
        book.entries.insert("#early".into(), Entry {
            word: "#early".into(), due: due[2], interval_days: 30.0,
            gloss: "a\t<&>\nline".into(),
            sightings: ["old", "Example.", " "].into_iter()
                .map(|s| Sighting { sentence: s.into(), app: "Test".into(), ts: t })
                .collect(),
            tags: vec!["two words".into(), "茶".into()],
            ..Entry::default()
        });
        for word in ["archived", "mastered"] {
            book.entries.insert(word.into(), Entry {
                word: word.into(), due: before - DAY, archived: word == "archived",
                stage: if word == "mastered" { INTERVALS.len() as u8 } else { 0 },
                ..Entry::default()
            });
        }
        let text = book.overdue_anki_tsv(&words, &due, t, before).unwrap();
        assert_eq!(text, format!(
            "{ANKI_HEADER}&#35;early\ta &lt;&amp;&gt;<br>line<br>Example.\ttwo_words 茶\nlate\tfallback\t\n"
        ));
    }

    #[test]
    fn overdue_anki_tsv_includes_words_beyond_the_review_round_and_keeps_ties_stable() {
        let mut book = lex();
        let before = now() / DAY * DAY;
        let t = before + 60;
        for i in 0..ROUND_LIMIT {
            let word = format!("word{i}");
            book.entries.insert(word.clone(), Entry {
                word, due: before - 1, ..Entry::default()
            });
        }
        // These words share a due second. Both rank below the first round,
        // with the shorter interval first despite the opposite lexical order.
        for (word, interval_days) in [("zeta", 30.0), ("alpha", 60.0)] {
            book.entries.insert(word.into(), Entry {
                word: word.into(), due: before - 2, interval_days, ..Entry::default()
            });
        }
        let plan = book.queue_at(t, None);
        let words: Vec<_> = plan.items.iter().map(|item| item.word.clone()).collect();
        let due: Vec<_> = plan.items.iter().map(|item| item.due).collect();
        assert_eq!(&words[ROUND_LIMIT..], ["zeta", "alpha"]);
        let text = book.overdue_anki_tsv(&words, &due, t, before).unwrap();
        let notes = text.strip_prefix(ANKI_HEADER).unwrap();
        assert!(notes.starts_with("zeta\t\t\nalpha\t\t\n"));
        assert_eq!(notes.lines().count(), ROUND_LIMIT + 2);
    }

    #[test]
    fn overdue_anki_tsv_rejects_empty_subsets_and_stale_full_snapshots() {
        let mut book = lex();
        let before = now() / DAY * DAY;
        let t = before + 60;
        let words = ["past".to_string(), "today".to_string()];
        let due = [before - 1, before];
        for (word, due) in words.iter().zip(due) {
            book.entries.insert(key(word), Entry {
                word: word.clone(), due, ..Entry::default()
            });
        }
        assert_eq!(
            book.overdue_anki_tsv(&words, &due, t, before - 1).unwrap_err(),
            wordbook::Error::Empty
        );
        assert!(book.overdue_anki_tsv(&words, &due, t, t + 1).is_err());
        assert!(book.overdue_anki_tsv(&words, &due, t - DAY, before - DAY).is_err());
        assert!(book.overdue_anki_tsv(&words[..1], &due[..1], t, before).is_err());
        assert!(book.overdue_anki_tsv(&words, &due[..1], t, before).is_err());
        let mut reversed = words.clone();
        reversed.reverse();
        assert!(book.overdue_anki_tsv(&reversed, &[due[1], due[0]], t, before).is_err());
        // A non-exported word is still part of the snapshot, even if its rank is unchanged.
        book.entries.get_mut("today").unwrap().due += 1;
        assert!(book.overdue_anki_tsv(&words, &due, t, before).is_err());
    }

    #[test]
    fn weak_anki_tsv_and_meanings_match_review_order_across_batches() {
        let mut book = lex();
        let t = 100 * DAY + 100;
        for i in 0..ROUND_LIMIT {
            let word = format!("older{i:02}");
            book.entries.insert(word.clone(), Entry {
                word, stage: 7, due: 1, ..Entry::default()
            });
        }
        for (word, stage, due) in [
            ("plain", 0, t - 1), ("#shared", 0, t), ("other", 0, t),
            ("learning", 1, t - DAY), ("later", 0, t + 1), ("archived", 0, 0),
            ("mastered", INTERVALS.len() as u8, 0),
        ] {
            book.entries.insert(key(word), Entry {
                word: word.into(), stage, due, archived: word == "archived",
                definition: "fallback".into(), ..Entry::default()
            });
        }
        let shared = book.entries.get_mut("#shared").unwrap();
        shared.tags = vec!["two words".into(), "茶".into()];
        shared.gloss = "a\t<&>\r\nline".into();
        shared.sightings = ["old", "Example.", " "].into_iter()
            .map(|s| Sighting { sentence: s.into(), app: "Test".into(), ts: t })
            .collect();
        let stats = book.vocabulary_stats_at(t);
        let plan = stats.weak_queue;
        assert_eq!(plan.next_due, Some(t + 1));
        assert_eq!(plan.items.len(), stats.due);
        assert_eq!(stats.due, ROUND_LIMIT + 4);
        let round = book.weak_queue_at(t).round;
        assert!(round.cards.iter().map(|c| &c.word).eq(plan.items.iter().take(ROUND_LIMIT).map(|i| &i.word)));
        let meanings = book.weak_meanings_at(&plan, t).unwrap();
        assert_eq!(meanings.len(), stats.due);
        assert_eq!(meanings[..4], ["fallback", "a\t<&>\r\nline", "fallback", "fallback"]);
        assert!(meanings[4..].iter().all(String::is_empty));
        let text = book.weak_anki_tsv_at(&plan, t).unwrap();
        let notes = text.strip_prefix(ANKI_HEADER).unwrap();
        assert_eq!(notes.lines().count(), ROUND_LIMIT + 4);
        assert!(notes.starts_with(concat!(
            "plain\tfallback\t\n&#35;shared\ta &lt;&amp;&gt;<br>line<br>Example.\ttwo_words 茶\n",
            "other\tfallback\t\nlearning\tfallback\t\nolder00\t\t\n"
        )));
        assert!(notes.ends_with("older29\t\t\n"));
        assert!(book.weak_anki_tsv_at(&plan, t + 1).is_err());
        assert!(book.weak_meanings_at(&plan, t + 1).is_err());
        book.entries.get_mut("older29").unwrap().due = 2;
        assert!(book.weak_anki_tsv_at(&plan, t).is_err());
        assert!(book.weak_meanings_at(&plan, t).is_err());
    }

    #[test]
    fn weak_copies_reject_blank_words_even_when_the_snapshot_matches() {
        let t = 100 * DAY + 100;
        for word in ["", " \t ", "\0\u{7f}\u{85}", "\u{feff}"] {
            let mut book = lex();
            book.entries.insert("bad".into(), Entry {
                word: word.into(), due: t, ..Entry::default()
            });
            let plan = book.vocabulary_stats_at(t).weak_queue;
            assert_eq!(plan.items.len(), 1);
            assert_eq!(book.weak_meanings_at(&plan, t).unwrap_err(), wordbook::Error::Export);
            assert_eq!(book.weak_anki_tsv_at(&plan, t).unwrap_err(), wordbook::Error::Export);
        }
    }

    #[test]
    fn weak_meanings_require_the_full_current_ranking_even_when_count_is_unchanged() {
        let mut book = lex();
        let t = 100 * DAY + 100;
        let empty = book.vocabulary_stats_at(t).weak_queue;
        assert_eq!(book.weak_meanings_at(&empty, t).unwrap_err(), wordbook::Error::Empty);
        for (word, stage, due) in [("first", 0, t), ("second", 1, t - 10), ("later", 0, t + 60)] {
            book.entries.insert(word.into(), Entry {
                word: word.into(), stage, due, gloss: format!("  {word} meaning  "),
                note: "not part of the checklist".into(), ..Entry::default()
            });
        }
        let mut plan = book.vocabulary_stats_at(t).weak_queue;
        assert_eq!(book.weak_meanings_at(&plan, t + 1).unwrap(), ["first meaning", "second meaning"]);
        assert!(book.weak_meanings_at(&plan, t - 1).is_err());
        assert!(book.weak_meanings_at(&plan, t + DAY).is_err());
        plan.items.swap(0, 1);
        assert!(book.weak_meanings_at(&plan, t).is_err());
        plan.items.pop();
        assert!(book.weak_meanings_at(&plan, t).is_err());

        let plan = book.vocabulary_stats_at(t).weak_queue;
        book.entries.get_mut("second").unwrap().stage = 2;
        assert!(book.weak_meanings_at(&plan, t).is_err());
        let plan = book.vocabulary_stats_at(t).weak_queue;
        book.entries.get_mut("later").unwrap().due = t + 2;
        assert!(book.weak_meanings_at(&plan, t).is_err());
    }

    #[test]
    fn weak_anki_tsv_rejects_empty_partial_expired_and_changed_rankings() {
        let mut book = lex();
        let t = 100 * DAY + 100;
        let empty = book.vocabulary_stats_at(t).weak_queue;
        assert_eq!(book.weak_anki_tsv_at(&empty, t).unwrap_err(), wordbook::Error::Empty);
        for word in ["first", "last"] {
            book.entries.insert(word.into(), Entry {
                word: word.into(), due: t - 5, ..Entry::default()
            });
        }
        let mut plan = book.vocabulary_stats_at(t).weak_queue;
        assert!(book.weak_anki_tsv_at(&plan, t + 1).is_ok());
        assert!(book.weak_anki_tsv_at(&plan, t - 1).is_err());
        assert!(book.weak_anki_tsv_at(&plan, t + DAY).is_err());
        plan.items.swap(0, 1);
        assert!(book.weak_anki_tsv_at(&plan, t).is_err());
        plan.items.pop();
        assert!(book.weak_anki_tsv_at(&plan, t).is_err());
        let plan = book.vocabulary_stats_at(t).weak_queue;
        // A stage or schedule change can leave both the count and order intact.
        book.entries.get_mut("last").unwrap().stage = 1;
        assert!(book.weak_anki_tsv_at(&plan, t).is_err());
        book.entries.get_mut("last").unwrap().stage = 0;
        book.entries.get_mut("last").unwrap().due = t;
        assert!(book.weak_anki_tsv_at(&plan, t).is_err());
        book.entries.get_mut("last").unwrap().due = t - 5;
        book.entries.insert("replacement".into(), Entry {
            word: "replacement".into(), due: t - 5, ..Entry::default()
        });
        assert!(book.weak_anki_tsv_at(&plan, t).is_err());
        book.entries.get_mut("last").unwrap().archived = true;
        assert!(book.weak_anki_tsv_at(&plan, t).is_err());
    }

    #[test]
    fn weak_anki_tsv_rejects_an_earlier_expiry_even_before_membership_changes() {
        let mut book = lex();
        let t = 100 * DAY + 100;
        for (word, due) in [("ready", t), ("later", t + 60)] {
            book.entries.insert(word.into(), Entry {
                word: word.into(), due, ..Entry::default()
            });
        }
        let plan = book.vocabulary_stats_at(t).weak_queue;
        assert_eq!(plan.next_due, Some(t + 60));
        book.entries.get_mut("later").unwrap().due = t + 1;
        assert!(book.weak_anki_tsv_at(&plan, t).is_err());
        let fresh = book.vocabulary_stats_at(t).weak_queue;
        assert_eq!(fresh.next_due, Some(t + 1));
        assert!(book.weak_anki_tsv_at(&fresh, t).is_ok());
    }

    #[test]
    fn weak_queue_ranks_across_tags_before_limiting_and_excludes_ineligible_words() {
        let mut book = lex();
        let t = 100 * DAY;
        for i in 0..ROUND_LIMIT {
            let word = format!("older{i:02}");
            book.entries.insert(
                word.clone(),
                Entry {
                    word,
                    stage: 7,
                    due: 1,
                    tags: vec!["old".into()],
                    ..Entry::default()
                },
            );
        }
        for (word, stage, due, archived, tags) in [
            ("shared", 0, t, false, vec!["a", "b"]),
            ("other", 0, t, false, vec!["b"]),
            ("plain", 0, t - 1, false, vec![]),
            ("learning", 1, t - DAY, false, vec!["a"]),
            ("later", 0, t + 1, false, vec!["a"]),
            ("mastered", 8, 0, false, vec!["b"]),
            ("archived", 0, 0, true, vec![]),
        ] {
            book.entries.insert(
                word.into(),
                Entry {
                    word: word.into(),
                    stage,
                    due,
                    archived,
                    tags: tags.into_iter().map(String::from).collect(),
                    ..Entry::default()
                },
            );
        }
        let plan = book.weak_queue_at(t);
        assert_eq!(plan.as_of, t);
        assert_eq!(plan.ready_count, ROUND_LIMIT + 4);
        let cards = &plan.round.cards;
        assert_eq!(cards.len(), ROUND_LIMIT);
        let first: Vec<_> = cards.iter().take(4).map(|card| card.word.as_str()).collect();
        assert_eq!(first, ["plain", "other", "shared", "learning"]);
        assert_eq!(cards[4].word, "older00");
        for card in cards {
            book.entries.get_mut(&card.word).unwrap().due = t + DAY;
        }
        let last = book.weak_queue_at(t);
        assert_eq!(last.ready_count, 4);
        assert_eq!(last.round.cards.len(), 4);
        let tail: Vec<_> = last.round.cards.iter().map(|card| card.word.as_str()).collect();
        assert_eq!(tail, ["older26", "older27", "older28", "older29"]);
        assert_eq!(book.weak_queue_at(t + 1).round.cards[0].word, "later");
    }

    #[test]
    fn weak_queue_uses_due_grading_and_refreshes_mastery_for_all_tags() {
        let (mut book, path) = persisted_lex("weak");
        book.entries.insert(
            "river".into(),
            Entry {
                word: "river".into(),
                tags: vec!["a".into(), "b".into()],
                stage: 7,
                interval_days: 60.0,
                reviews: 3,
                ..Entry::default()
            },
        );
        let plan = book.weak_queue();
        let word = &plan.round.cards[0].word;
        book.grade_due(word, ReviewGrade::Easy).unwrap();
        assert_eq!(book.grade_due(word, ReviewGrade::Easy).unwrap_err(), GradeError::Stale);
        let loaded = Lexicon::load_at(path.clone());
        std::fs::remove_file(path).unwrap();
        assert!(loaded.weak_queue().round.cards.is_empty());
        assert_eq!(loaded.entries[word].last_grade, "easy");
        assert_eq!(loaded.review_events.as_ref().unwrap().len(), 1);
        let stats = loaded.vocabulary_stats();
        assert_eq!((stats.mastered, stats.due), (1, 0));
        for tag in ["a", "b"] {
            assert_eq!(stats.tags[tag].mastered, 1);
            assert_eq!(stats.tags[tag].reviews, 4);
        }
    }

    #[test]
    fn overdue_round_checks_the_whole_batch_and_preserves_local_date_order() {
        let mut book = lex();
        let before = now() - 60;
        for i in 0..=ROUND_LIMIT {
            let word = format!("word{i:02}");
            book.entries.insert(word.clone(), Entry {
                word, due: before - 1, tags: vec![" Water ".into()], ..Entry::default()
            });
        }
        let items: Vec<_> = (0..=ROUND_LIMIT).rev().map(|i| (format!("word{i:02}"), before - 1)).collect();
        let tag = Some("water");
        let batch = &items[..ROUND_LIMIT];
        let round = book.overdue_round(batch, before, tag).unwrap();
        assert!(round.cards.iter().map(|c| &c.word).eq(batch.iter().map(|(w, _)| w)));
        for invalid in [&items[..], &[], &[items[0].clone(), items[0].clone()]] {
            assert_eq!(book.overdue_round(invalid, before, tag).unwrap_err(), GradeError::Stale);
        }
        for scope in [Some(" "), Some("travel")] {
            assert_eq!(book.overdue_round(batch, before, scope).unwrap_err(), GradeError::Stale);
        }
        assert_eq!(book.overdue_round(batch, before - 1, tag).unwrap_err(), GradeError::Stale);
        book.entries.get_mut("word01").unwrap().archived = true;
        assert_eq!(book.overdue_round(batch, before, tag).unwrap_err(), GradeError::Stale);
    }

    #[test]
    fn overdue_grade_rejects_changed_dates_and_tags_before_scheduling_once() {
        let mut book = lex();
        let before = now() - 60;
        let mut check = OverdueCheck { due: before - DAY, before, tag: Some(" ".into()) };
        book.entries.insert("river".into(), Entry {
            word: "river".into(), due: check.due + 1, ..Entry::default()
        });
        let grade = ReviewGrade::Good;
        assert_eq!(book.grade_overdue("river", grade, &check).unwrap_err(), GradeError::Stale);
        check.due += 1;
        book.entries.get_mut("river").unwrap().tags.push("water".into());
        assert_eq!(book.grade_overdue("river", grade, &check).unwrap_err(), GradeError::Stale);
        check.tag = Some("water".into());
        let stats = book.grade_overdue("river", grade, &check).unwrap();
        assert_eq!(stats.today_reviewed, 1);
        assert_eq!(book.grade_overdue("river", grade, &check).unwrap_err(), GradeError::Stale);
        let entry = &book.entries["river"];
        assert_eq!((entry.reviews, entry.interval_days), (1, 1.0));
        assert!(entry.due > before);
    }

    #[test]
    fn tag_plan_separates_new_and_review_caps_and_keeps_full_export_order() {
        let mut book = lex();
        for (word, reviews, echoes) in [("a", 0, 0), ("b", 0, 0), ("c", 0, 1), ("d", 3, 0)] {
            book.entries.insert(word.into(), Entry {
                word: word.into(), reviews, echoes, tags: vec![" Water ".into(), "water".into()],
                ..Entry::default()
            });
        }
        let limits = TagLimits { new_limit: 1, review_limit: 1 };
        book.set_tag_plan("water".into(), Some(limits)).unwrap();
        let queue = book.tag_queue("water");
        assert_eq!(queue.ready_count, 4);
        let words: Vec<_> = queue.items.iter().map(|item| item.word.clone()).collect();
        assert_eq!(words, ["a", "b", "c", "d"]);
        assert_eq!(book.queue_export_entries(&words, queue.as_of, Some("water")).unwrap().len(), 4);
        assert!(queue.round.cards.iter().map(|card| card.word.as_str()).eq(["a", "c"]));
        let plan = queue.round.plan.unwrap();
        assert_eq!(plan.eligible, 2);
        assert_eq!(plan.blocked_new.as_deref(), Some("water"));
        assert_eq!(plan.blocked_review.as_deref(), Some("water"));
        assert_eq!(book.tag_plans()[0].usage.new_done, 0);
        book.grade_due("a", ReviewGrade::Good).unwrap();
        assert_eq!(book.grade_due("b", ReviewGrade::Easy).unwrap_err(), GradeError::NewLimit);
        assert_eq!(book.today_queue().round.cards[0].word, "c");
        book.grade_due("c", ReviewGrade::Again).unwrap();
        assert_eq!(book.grade_due("d", ReviewGrade::Good).unwrap_err(), GradeError::ReviewLimit);
        assert_eq!(book.grade_focused(ReviewFocus::Wrong, "c", ReviewGrade::Hard).unwrap_err(), GradeError::ReviewLimit);
        assert!(book.review_round().cards.is_empty());
        assert!(book.weak_queue().round.cards.is_empty());
        assert!(book.focused_round(ReviewFocus::Wrong).cards.is_empty());
        assert!(book.tag_queue("water").items.iter().all(|e| e.plan_blocked == Some(true)));
        assert_eq!(book.echo_stats().today_reviewed, 2);
        let progress = book.vocabulary_stats().tag_plans.remove(0);
        assert_eq!(serde_json::to_value(progress).unwrap(), serde_json::json!({
            "tag": "water", "new_done": 1, "review_done": 1, "new_limit": 1, "review_limit": 1,
        }));
        let tomorrow = (now() / DAY + 1) * DAY;
        assert_eq!(book.study_plans.progress(tomorrow)[0].usage.new_done, 0);
        assert_eq!(book.queue_at(tomorrow, Some("water")).round.cards.len(), 2);
    }

    #[test]
    fn tag_plan_shared_tags_persist_and_undo_preserves_edited_limits() {
        let (mut book, path) = persisted_lex("tag-plan");
        for word in ["river", "lake"] {
            book.entries.insert(word.into(), Entry {
                word: word.into(), tags: vec!["water".into(), "travel".into()], ..Entry::default()
            });
        }
        let limits = TagLimits { new_limit: 1, review_limit: 5 };
        book.set_tag_plan("water".into(), Some(limits)).unwrap();
        let id = book.grade_due("river", ReviewGrade::Again).unwrap().undo_id.unwrap();
        book.set_tag_plan("travel".into(), Some(limits)).unwrap();
        book.set_tag_plan("water".into(), Some(TagLimits { new_limit: 4, ..limits })).unwrap();
        let reopened = Lexicon::load_at(path.clone());
        assert!(reopened.tag_plans().iter().all(|p| p.usage.new_done == 1));
        assert_eq!(reopened.tag_queue("water").round.plan.unwrap().blocked_new.as_deref(), Some("travel"));
        assert_eq!(book.grade_due("lake", ReviewGrade::Hard).unwrap_err(), GradeError::NewLimit);
        book.undo_grade("river", &id).unwrap();
        let mut reopened = Lexicon::load_at(path.clone());
        assert_eq!(reopened.tag_plans()[1].limits.new_limit, 4);
        assert!(reopened.tag_plans().iter().all(|p| p.usage.new_done == 0));
        reopened.grade_due("lake", ReviewGrade::Good).unwrap();
        reopened.set_tag_plan("travel".into(), None).unwrap();
        assert_eq!(reopened.tag_queue("water").round.cards.len(), 1);
        reopened.set_tag_plan("travel".into(), Some(limits)).unwrap();
        assert!(reopened.tag_queue("water").round.cards.is_empty());
        assert_full_save(&reopened);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn tag_plan_skips_full_tags_before_batch_limit_and_never_charges_a_blocked_word() {
        let mut book = lex();
        for i in 0..=ROUND_LIMIT {
            let word = format!("word{i:02}");
            book.entries.insert(word.clone(), Entry {
                word, due: i as u64, tags: vec!["paused".into(), "other".into()], ..Entry::default()
            });
        }
        book.entries.insert("free".into(), Entry {
            word: "free".into(), due: 42, tags: vec!["other".into()], ..Entry::default()
        });
        book.set_tag_plan("other".into(), Some(TagLimits { new_limit: 1, review_limit: 1 })).unwrap();
        book.set_tag_plan("paused".into(), Some(TagLimits { new_limit: 0, review_limit: 0 })).unwrap();
        for round in [book.review_round(), book.weak_queue().round, book.tag_queue("other").round] {
            assert_eq!(round.cards.len(), 1);
            assert_eq!(round.cards[0].word, "free");
        }
        let before = now() - 1;
        let check = OverdueCheck { before, due: 0, tag: Some("other".into()) };
        assert_eq!(book.grade_overdue("word00", ReviewGrade::Easy, &check).unwrap_err(), GradeError::NewLimit);
        assert!(book.tag_plans().iter().all(|p| p.usage.new_done == 0));
        book.grade_due("free", ReviewGrade::Easy).unwrap();
        assert_eq!(book.tag_plans()[0].usage.new_done, 1);
        assert_eq!(book.tag_plans()[1].usage.new_done, 0);
    }

    #[test]
    fn tag_plan_validation_legacy_loading_and_failure_do_not_lose_progress() {
        let (mut book, path) = persisted_lex("plan-retry");
        let prior = parse_lexicon_bytes(br#"{"schema_version":1,"entries":[]}"#).unwrap();
        assert!(prior.study_plans.is_empty());
        book.entries.insert("alpha".into(), Entry {
            word: "alpha".into(), tags: vec!["a".into()], ..Entry::default()
        });
        let limits = TagLimits { new_limit: 999, review_limit: 0 };
        for tag in ["", " ", "b", "A"] {
            assert_eq!(book.set_tag_plan(tag.into(), Some(limits)).unwrap_err(), "planTagMissing");
        }
        let invalid = TagLimits { review_limit: 1000, ..limits };
        assert_eq!(book.set_tag_plan("a".into(), Some(invalid)).unwrap_err(), "planInvalid");
        book.set_tag_plan("a".into(), Some(limits)).unwrap();
        book.path = path.join("impossible.json");
        assert_eq!(book.grade_due("alpha", ReviewGrade::Good).unwrap_err(), GradeError::Save);
        assert_eq!(book.tag_plans()[0].usage.new_done, 0);
        assert_eq!(book.set_tag_plan("a".into(), None).unwrap_err(), "planSaveFailed");
        book.path = path.clone();
        let id = book.grade_due("alpha", ReviewGrade::Good).unwrap().undo_id.unwrap();
        book.path = path.join("impossible.json");
        assert_eq!(book.undo_grade("alpha", &id).unwrap_err(), GradeError::Save);
        assert_eq!(book.tag_plans()[0].usage.new_done, 1);
        book.path = path.clone();
        book.remove("alpha").unwrap();
        assert_eq!(book.set_tag_plan("a".into(), Some(limits)).unwrap_err(), "planTagMissing");
        assert!(book.set_tag_plan("a".into(), None).unwrap().is_empty());
        assert!(Lexicon::load_at(path.clone()).tag_plans().is_empty());
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn tag_review_filters_before_ranking_and_limiting_the_round() {
        let mut book = lex();
        let t = 100 * DAY;
        for i in 0..65 {
            let word = format!("word{i:02}");
            book.entries.insert(word.clone(), Entry {
                word,
                tags: vec![if i < 32 { "other" } else { " 語言 " }.into()],
                due: t - DAY,
                interval_days: (i + 1) as f32,
                ..Entry::default()
            });
        }
        let plan = book.queue_at(t, Some("語言"));
        assert_eq!((plan.ready_count, plan.round.cards.len()), (33, 30));
        assert_eq!(plan.round.cards[0].word, "word32");
        assert_eq!(plan.round.cards[29].word, "word61");
        assert_eq!(book.today_queue_at(t).round.cards[0].word, "word00");
    }

    #[test]
    fn tag_review_saves_once_and_reschedules_the_word_for_every_tag() {
        let (mut book, path) = persisted_lex("tags");
        book.entries.insert("river".into(), Entry {
            word: "river".into(),
            tags: vec!["water".into(), "travel".into()],
            ..Entry::default()
        });
        let card = &book.tag_queue("water").round.cards[0];
        let stats = book.grade_due(&card.word, ReviewGrade::Good).unwrap();
        assert_eq!(stats.today_reviewed, 1);
        assert_eq!(book.grade_due(&card.word, ReviewGrade::Good).unwrap_err(), GradeError::Stale);
        let loaded = Lexicon::load_at(path.clone());
        let entry = &loaded.entries["river"];
        assert_eq!(entry.reviews, 1);
        assert_eq!(entry.interval_days, card.preview.good);
        for tag in ["water", "travel"] {
            assert_eq!(loaded.tag_queue(tag).ready_count, 0);
            assert_eq!(loaded.queue_at(entry.due, Some(tag)).ready_count, 1);
        }
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn today_queue_ranks_relative_overdue_then_due_then_word_and_respects_utc() {
        let mut book = lex();
        let t = 100 * DAY + DAY / 2;
        let midnight = 101 * DAY;
        for (word, due, interval_days, stage) in [
            ("long", t - 2 * DAY, 10.0, 0),
            ("new", t - DAY / 2, 0.0, 0),
            ("legacy", t - DAY, 0.0, 1), // two days, tied with new
            ("zeta", t, 2.0, 0),
            ("alpha", t, 1.0, 0),
            ("last", midnight - 1, 0.0, 0),
            ("later", t + 60, 0.0, 0),
            ("tomorrow", midnight, 1.0, 0),
            ("archived", t + 1, 1.0, 0),
            ("mastered", 0, 0.0, 8),
        ] {
            book.entries.insert(word.into(), Entry {
                word: word.into(),
                due,
                interval_days,
                stage,
                archived: word == "archived",
                ..Entry::default()
            });
        }
        let plan = book.today_queue_at(t);
        assert_eq!(plan.as_of, t);
        assert_eq!(plan.ready_count, book.due_count_at(t));
        assert_eq!(plan.next_due, Some(t + 60));
        let words: Vec<_> = plan.items.iter().map(|e| e.word.as_str()).collect();
        assert_eq!(words, ["legacy", "new", "long", "alpha", "zeta", "later", "last"]);
        assert_eq!(plan.items[0].interval_days, 2.0);
        assert_eq!(plan.items[1].interval_days, 1.0);
        let cards: Vec<_> = plan.round.cards.iter().map(|c| c.word.as_str()).collect();
        assert_eq!(cards, words[..5]);
        assert_eq!(book.today_queue_at(t + 59).ready_count, 5);
        assert_eq!(book.today_queue_at(t + 60).ready_count, 6);
        assert_eq!(book.today_queue_at(midnight - 1).ready_count, 7);
        let tomorrow = book.today_queue_at(midnight);
        assert_eq!(tomorrow.ready_count, 8);
        assert_eq!(tomorrow.next_due, None);
    }

    #[test]
    fn today_queue_ranks_the_whole_book_before_limiting_cards_and_omits_future_answers() {
        let mut book = lex();
        let t = 50 * DAY;
        for i in 0..40 {
            let word = format!("word{i:02}");
            book.entries.insert(word.clone(), Entry {
                word,
                due: t - DAY,
                interval_days: (40 - i) as f32,
                note: "only for the editor".into(),
                definition: format!("answer{i:02}"),
                ..Entry::default()
            });
        }
        let plan = book.today_queue_at(t);
        assert_eq!((plan.ready_count, plan.items.len(), plan.round.cards.len()), (40, 40, 30));
        for (i, card) in plan.round.cards.iter().enumerate() {
            assert_eq!(card.word, format!("word{:02}", 39 - i));
            assert_eq!(card.word, plan.items[i].word);
            assert_eq!(card.preview.again, 1.0);
        }
        let json = serde_json::to_string(&plan).unwrap();
        assert!(!json.contains("only for the editor"));
        assert!(!json.contains("answer09"));
        let waiting = book.today_queue_at(t - 2 * DAY);
        assert!(waiting.items.is_empty() && waiting.round.cards.is_empty());
        assert_eq!(waiting.next_due, Some(t - DAY));
    }

    #[test]
    fn undo_grade_restores_schedule_mastery_counters_and_weekly_events_on_disk() {
        for grade in [ReviewGrade::Again, ReviewGrade::Hard, ReviewGrade::Good, ReviewGrade::Easy] {
            let (mut book, path) = persisted_lex("undo");
            let original = Entry {
                word: "river".into(), due: 42, stage: 6, interval_days: 60.0, reviews: 4,
                last_forgot: 5, correct_streak: 2, lapses: 3, last_grade: "good".into(),
                ease: 2.5, tags: vec!["water".into()], ..Entry::default()
            };
            book.entries.insert("river".into(), original.clone());
            book.daily_counts.insert(day_key(now() - DAY), 3);
            book.daily_counts.insert(day_key(0), 7);
            book.best_streak = 1;
            let counts = book.daily_counts.clone();
            let reply = book.grade_due("river", grade).unwrap();
            let id = reply.undo_id.unwrap();
            assert_eq!((reply.due_count, reply.today_reviewed, reply.current_streak), (0, 1, 2));
            assert_eq!(book.review_events.as_ref().unwrap().len(), 1);
            book.set_goal(22).unwrap();
            book.entries.get_mut("river").unwrap().note = "keep me".into();
            let restored = book.undo_grade("river", &id).unwrap();
            assert!(restored.undo_id.is_none());
            assert_eq!((restored.today_reviewed, restored.daily_goal, restored.due_count), (0, 22, 1));
            assert_eq!((restored.current_streak, restored.best_streak, restored.mastered_count), (1, 1, 0));
            assert_eq!(book.daily_counts, counts);
            assert_eq!(book.due_count(), 1);
            assert_eq!(book.tag_queue("water").ready_count, 1);
            assert_eq!(book.undo_grade("river", &id).unwrap_err(), GradeError::Stale);
            let reopened = Lexicon::load_at(path.clone());
            assert!(RatingState::capture(&reopened.entries["river"]) == RatingState::capture(&original));
            assert_eq!(reopened.entries["river"].note, "keep me");
            assert_eq!(reopened.daily_counts, counts);
            assert!(reopened.review_events.unwrap().is_empty());
            let revised = book.grade_due("river", ReviewGrade::Hard).unwrap();
            assert_ne!(revised.undo_id.as_deref(), Some(id.as_str()));
            assert_eq!(book.undo_grade("river", &id).unwrap_err(), GradeError::Stale);
            assert_eq!(book.entries["river"].reviews, 5);
            assert_eq!(revised.today_reviewed, 1);
            assert_full_save(&book);
            std::fs::remove_file(path).unwrap();
        }
    }

    #[test]
    fn undo_grade_failure_keeps_the_saved_rating_and_retry_restores_legacy_history() {
        let (mut book, path) = persisted_lex("undo-retry");
        book.review_events = None;
        for word in ["alpha", "beta"] {
            book.entries.insert(word.into(), Entry { word: word.into(), ..Entry::default() });
        }
        let id = book.grade_due("alpha", ReviewGrade::Again).unwrap().undo_id.unwrap();
        let saved = std::fs::read(&path).unwrap();
        book.path = path.join("impossible.json");
        assert_eq!(book.grade_due("beta", ReviewGrade::Easy).unwrap_err(), GradeError::Save);
        assert_eq!(book.undo_grade("alpha", &id).unwrap_err(), GradeError::Save);
        assert_eq!(book.echo_stats().today_reviewed, 1);
        assert_eq!(book.due_count(), 1);
        assert_eq!(book.entries["alpha"].lapses, 1);
        assert_eq!(book.review_events.as_ref().unwrap().len(), 1);
        assert_eq!(std::fs::read(&path).unwrap(), saved);
        book.path = path.clone();
        assert_eq!(book.undo_grade("alpha", &id).unwrap().due_count, 2);
        assert!(Lexicon::load_at(path.clone()).review_events.is_none());
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn undo_grade_only_accepts_the_latest_unchanged_card_and_restores_same_day_count() {
        let mut book = lex();
        for word in ["alpha", "beta"] {
            book.entries.insert(word.into(), Entry { word: word.into(), ..Entry::default() });
        }
        let first = book.grade_due("alpha", ReviewGrade::Again).unwrap().undo_id.unwrap();
        let last = book.grade_due("beta", ReviewGrade::Good).unwrap().undo_id.unwrap();
        assert_eq!(book.undo_grade("alpha", &first).unwrap_err(), GradeError::Stale);
        assert_eq!(book.undo_grade("alpha", &last).unwrap_err(), GradeError::Stale);
        assert_eq!(book.undo_grade("beta", &last).unwrap().today_reviewed, 1);
        assert_eq!(book.review_events.as_ref().unwrap().len(), 1);
        assert_eq!(book.undo_grade("alpha", &first).unwrap_err(), GradeError::Stale);
        let latest = book.grade_due("beta", ReviewGrade::Good).unwrap().undo_id.unwrap();
        book.entries.get_mut("beta").unwrap().due += 1;
        assert_eq!(book.undo_grade("beta", &latest).unwrap_err(), GradeError::Stale);
        assert_eq!(book.echo_stats().today_reviewed, 2);
    }

    #[test]
    fn today_queue_grades_persist_once_and_reenter_at_the_scheduled_second() {
        for (grade, days) in [
            (ReviewGrade::Again, 1.0),
            (ReviewGrade::Hard, 12.0),
            (ReviewGrade::Good, 25.0),
            (ReviewGrade::Easy, 32.5),
        ] {
            let (mut book, path) = persisted_lex("today");
            book.entries.insert("river".into(), Entry {
                word: "river".into(),
                reviews: 3,
                ease: 2.5,
                interval_days: 10.0,
                ..Entry::default()
            });
            let plan = book.today_queue();
            assert_eq!(plan.ready_count, 1);
            let card = &plan.round.cards[0];
            let preview = match grade {
                ReviewGrade::Again => card.preview.again,
                ReviewGrade::Hard => card.preview.hard,
                ReviewGrade::Good => card.preview.good,
                ReviewGrade::Easy => card.preview.easy,
            };
            let stats = book.grade_due(&card.word, grade).unwrap();
            assert_eq!((stats.today_reviewed, stats.due_count), (1, 0));
            assert_eq!(book.grade_due(&card.word, grade).unwrap_err(), GradeError::Stale);
            let loaded = Lexicon::load_at(path.clone());
            let entry = &loaded.entries["river"];
            assert_eq!(entry.interval_days, days);
            assert_eq!(preview, days.round());
            assert_eq!(entry.reviews, 4);
            assert_eq!(entry.lapses, u32::from(grade == ReviewGrade::Again));
            let rated_at = entry.due - (days * DAY as f32) as u64;
            assert!((plan.as_of..=now()).contains(&rated_at));
            let after = loaded.today_queue_at(rated_at);
            let snapshot = loaded.vocabulary_stats_at(rated_at);
            assert_eq!((snapshot.total, snapshot.learning, snapshot.due), (1, 1, 0));
            assert_eq!(snapshot.today.reviewed, 1);
            assert_eq!(snapshot.last_7.reviewed, 1);
            assert_eq!(snapshot.last_30.reviewed, 1);
            assert!(after.items.is_empty());
            assert_eq!(after.next_due, Some(entry.due));
            assert_eq!(after.round.progress.today_reviewed, 1);
            assert_eq!(loaded.today_queue_at(entry.due - 1).ready_count, 0);
            assert_eq!(loaded.today_queue_at(entry.due).ready_count, 1);
            std::fs::remove_file(path).unwrap();
        }
    }

    #[test]
    fn round_matches_due_order_progress_and_intervals_without_notes() {
        let mut l = lex();
        l.record_review_at(now());
        l.daily_goal = 20;
        for i in 0..100 {
            let word = format!("word{i}");
            let entry = Entry {
                word: word.clone(),
                gloss: format!("meaning {i}"),
                definition: format!("{word}\nexample"),
                sightings: vec![Sighting { sentence: format!("a {word}"), app: "Reader".into(), ts: 2 }],
                encounters: i + 1,
                added: u64::from(i),
                due: if i % 7 == 0 { u64::MAX } else { u64::from(i % 5) },
                stage: (i % 9) as u8,
                archived: i % 13 == 0,
                reviews: i % 4,
                lapses: i % 4,
                note: "not needed for review".into(),
                tags: vec!["skip".into()],
                ..Entry::default()
            };
            l.entries.insert(word, entry);
        }
        let round = l.review_round();
        let stats = l.echo_stats();
        assert_eq!(round.progress.today_reviewed, stats.today_reviewed);
        assert_eq!(round.progress.daily_goal, stats.daily_goal);
        assert_eq!(round.progress.current_streak, stats.current_streak);
        assert_eq!(round.cards.len(), 30);
        for (card, e) in round.cards.iter().zip(l.due(30)) {
            let actual = serde_json::to_value(card).unwrap();
            let mut expected = serde_json::to_value(&e).unwrap();
            expected.as_object_mut().unwrap().retain(|k, _| {
                matches!(k.as_str(), "word" | "gloss" | "definition" | "sightings" | "encounters" | "added")
            });
            expected["preview"] = serde_json::to_value(l.preview(&e.word).unwrap()).unwrap();
            expected["stubborn"] = serde_json::Value::Bool(e.lapses >= STUBBORN_MIN_LAPSES);
            assert_eq!(actual, expected);
        }
    }

    #[test]
    fn due_grading_rejects_changed_cards_and_duplicate_submissions() {
        let mut l = lex();
        assert!(l.review_round().cards.is_empty());
        for (word, archived, stage, due) in [
            ("archived", true, 0, 0),
            ("mastered", false, 8, 0),
            ("future", false, 0, u64::MAX),
            ("ready", false, 1, 0),
        ] {
            l.entries.insert(word.into(), Entry { word: word.into(), archived, stage, due, ..Entry::default() });
        }
        assert_eq!(l.review_round().cards.len(), 1);
        let stats = l.grade_due("Ready", ReviewGrade::Again).unwrap();
        assert_eq!(stats.due_count, 0);
        for word in ["archived", "mastered", "future", "deleted", "ready"] {
            assert_eq!(l.grade_due(word, ReviewGrade::Easy).unwrap_err(), GradeError::Stale);
        }
        assert_eq!(l.echo_stats().today_reviewed, 1);
        assert_eq!(l.entries["ready"].lapses, 1);
        assert_eq!(l.entries["ready"].reviews, 1);
        assert!(l.review_round().cards.is_empty());
    }

    #[test]
    fn consecutive_grades_and_goal_match_full_encoding() {
        let (mut l, path) = persisted_lex("review-cache");
        for word in ["alpha", "beta", "gamma", "take off"] {
            l.entries.insert(word.into(), Entry {
                word: word.into(),
                definition: "line\n\"quoted\" \\ 繁體 🚀".into(),
                note: "],\"daily_goal\":90,\u{0000}".into(),
                tags: vec!["語言".into(), word.into()],
                ..Entry::default()
            });
        }
        for (word, grade) in [
            ("ALPHA", ReviewGrade::Again),
            ("beta", ReviewGrade::Hard),
            ("gamma", ReviewGrade::Good),
            ("take   off", ReviewGrade::Easy),
        ] {
            l.grade_due(word, grade).unwrap();
            assert!(matches!(l.review_cache, ReviewCache::Ready(_)));
            assert_full_save(&l);
        }
        l.set_goal(41).unwrap();
        assert_full_save(&l);
        l.review_grade("alpha", ReviewGrade::Good).unwrap();
        assert_full_save(&l);
        let reopened = Lexicon::load_at(path.clone());
        assert_eq!(reopened.daily_goal, 41);
        assert_eq!(reopened.entries["alpha"].reviews, 2);
        assert_eq!(reopened.entries["alpha"].lapses, 1);
        assert_eq!(reopened.daily_counts.values().sum::<u32>(), 5);
        let _ = std::fs::remove_file(path);
    }

    fn assert_full_save(l: &Lexicon) {
        let expected = serde_json::to_vec(&l.snapshot(l.entries.values().collect())).unwrap();
        assert!(std::fs::read(&l.path).unwrap() == expected);
    }

    #[test]
    fn review_row_matches_derived_json_for_all_fields() {
        let mut entry = Entry {
            word: "引號 \"word\"".into(),
            gloss: "line\n\r\t\\\u{0}".into(),
            definition: "],\"daily_goal\":41, 🦀".repeat(64),
            encounters: u32::MAX,
            added: u64::MAX,
            last_seen: 13,
            sightings: vec![Sighting {
                sentence: "a \"quoted\" sentence".into(),
                app: "Reader".into(),
                ts: 42,
            }],
            mastered_at: u64::MAX,
            stage: u8::MAX,
            due: u64::MAX,
            reviews: 37,
            echoes: 14,
            note: "\u{8}\u{c} / \u{1f}".into(),
            tags: vec!["字".into(), "two words".into()],
            starred: true,
            archived: true,
            ease: 2.5,
            interval_days: 0.125,
            lapses: 3,
            last_forgot: 1700000000,
            correct_streak: 2,
            miss_streak: 4,
            dictation_drill: true,
            reading_quiz: true,
            last_grade: "again".into(),
            last_reviewed: u64::MAX,
            interval_setbacks: u32::MAX,
            leech_suspended: true,
        };
        let mut bytes = vec![b'['];
        for value in [
            2.5,
            -0.0,
            f32::MIN_POSITIVE,
            f32::MAX,
            f32::NAN,
            f32::INFINITY,
        ] {
            entry.ease = value;
            let start = bytes.len();
            ReviewRows::write_entry(&mut bytes, &entry).unwrap();
            assert!(bytes[start..] == serde_json::to_vec(&entry).unwrap());
        }
    }

    #[test]
    fn review_row_matches_serde_at_schedule_and_counter_boundaries() {
        let mut entry = Entry::default();
        let mut bytes = Vec::new();
        let mut check = |count: u64, value: f32| {
            entry.reviews = count as u32;
            entry.due = count;
            entry.starred = count & 1 != 0;
            entry.archived = count & 2 != 0;
            entry.ease = value;
            entry.interval_days = value;
            bytes.clear();
            ReviewRows::write_entry(&mut bytes, &entry).unwrap();
            assert_eq!(
                bytes,
                serde_json::to_vec(&entry).unwrap(),
                "{count}, {value:?}"
            );
        };
        for n in 0..=366 {
            let value = n as f32;
            for v in [value.next_down(), value, value.next_up()] {
                check(n, v);
            }
        }
        for v in [
            2.5_f32.next_down(),
            2.5,
            2.5_f32.next_up(),
            -0.0,
            -1.0,
            f32::MAX,
            f32::NEG_INFINITY,
            f32::INFINITY,
            f32::NAN,
        ] {
            check(u64::MAX, v);
        }
    }

    #[test]
    fn review_row_matches_serde_at_every_buffer_boundary() {
        let prefix = b"[{},";
        let entry = Entry {
            word: "詞條".into(),
            definition: "\"\\\n\r\t".repeat(16),
            encounters: 42,
            sightings: vec![Sighting {
                sentence: "one\n\r\ttwo".into(),
                app: "retry\n\u{1f}".into(),
                ts: 1_800_000_000,
            }],
            starred: true,
            tags: vec!["a".into(), "b".into()],
            ease: 2.5,
            interval_days: 12.0,
            ..Entry::default()
        };
        let mut expected = prefix.to_vec();
        for row in [&entry, &Entry::default()] {
            let start = expected.len();
            serde_json::to_writer(&mut expected, row).unwrap();
            // Exhaust the allocation at each byte, including inside an escape
            // and immediately before a field that falls back to serde_json.
            for capacity in start..=expected.len() {
                let mut out = Vec::with_capacity(capacity);
                out.extend_from_slice(&expected[..start]);
                ReviewRows::write_entry(&mut out, row).unwrap();
                assert_eq!(out, expected, "capacity {capacity}");
            }
            expected.push(b',');
        }
    }

    #[test]
    fn review_row_preserves_escape_runs_unicode_and_field_fallback() {
        let mut out = b"[{}, ".to_vec();
        let prefix = out.len();
        for offset in 0..16 {
            let plain = "x".repeat(offset);
            // These neighbours can also be flagged by a borrow in the
            // preceding lane. They must survive a restart as ordinary text.
            let common = format!("{plain}\n \"#\\]詞彙🦀\r\n\t\"\\{plain}");
            for control in 0..32u8 {
                let unusual = format!("{common}{}尾巴\n{plain}", char::from(control));
                let entry = Entry {
                    definition: common.repeat(3),
                    tags: vec![common.clone(), unusual.clone(), String::new(), "尾".into()],
                    sightings: vec![
                        Sighting {
                            sentence: common.clone(),
                            app: unusual.clone(),
                            ts: 1,
                        },
                        Sighting {
                            sentence: unusual,
                            app: common.clone(),
                            ts: 2,
                        },
                    ],
                    ..Entry::default()
                };
                out.truncate(prefix);
                ReviewRows::write_entry(&mut out, &entry).unwrap();
                assert_eq!(&out[..prefix], b"[{}, ");
                assert_eq!(
                    &out[prefix..],
                    serde_json::to_vec(&entry).unwrap(),
                    "offset {offset}, control {control}"
                );
            }
        }
    }

    #[test]
    fn review_row_matches_serde_at_every_escape_position() {
        let mut bytes = vec![b','];
        for offset in 0..16 {
            for ascii in 0..=127u8 {
                // Put the same byte in a full word and at the end of a
                // variable-length string. Neither contains any other escapes.
                let text = format!("{}{}", "a".repeat(offset), char::from(ascii));
                let entry = Entry {
                    word: format!("{text}詞彙🦀"),
                    note: text,
                    // Classify the byte again immediately after a known escape.
                    tags: vec![format!("\n{}詞", char::from(ascii))],
                    stage: ascii,
                    reviews: u32::from(ascii),
                    due: u64::from(ascii),
                    ..Entry::default()
                };
                bytes.truncate(1);
                ReviewRows::write_entry(&mut bytes, &entry).unwrap();
                assert!(
                    bytes[1..] == serde_json::to_vec(&entry).unwrap(),
                    "offset {offset}, byte {ascii}"
                );
            }
        }
    }

    #[test]
    fn saved_counts_expire_on_ties_and_clock_rollback_and_refresh_daily_progress() {
        let mut book = lex();
        let midnight = 7 * DAY;
        book.daily_counts.insert(day_key(midnight - 1), 3);
        book.daily_counts.insert(day_key(midnight), 1);
        for (word, due, archived, stage) in [
            ("one", midnight, false, 0),
            ("two", midnight, false, 0),
            ("later", midnight + 2, false, 0),
            ("archived", midnight - 1, true, 0),
            ("done", midnight - 1, false, 8),
        ] {
            book.entries.insert(
                word.into(),
                Entry {
                    word: word.into(),
                    due,
                    archived,
                    stage,
                    ..Entry::default()
                },
            );
        }
        book.review_cache = ReviewRows::build(&book.entries, b"[", REVIEW_CACHE_MAX_BYTES).unwrap();
        for (t, due, today, streak) in [
            (midnight - 2, 0, 3, 1),
            (midnight, 2, 1, 2),
            (midnight + 1, 2, 1, 2),
            (midnight + 2, 3, 1, 2),
            (midnight + DAY, 3, 0, 2),
            (midnight - 1, 0, 3, 1),
        ] {
            let s = book.saved_stats_at(t);
            assert_eq!(
                (s.due_count, s.today_reviewed, s.current_streak),
                (due, today, streak)
            );
            assert_eq!((s.mastered_count, s.new_count, s.total_active), (1, 3, 4));
            assert_eq!(book.due_count_at(t), due);
            let ReviewCache::Ready(rows) = &book.review_cache else {
                panic!("expected cached counts");
            };
            assert!(rows.counts.due.valid_at(t));
        }
    }

    #[test]
    fn cached_counts_follow_grades_including_legacy_regrades_and_archived_words() {
        let (mut book, path) = persisted_lex("review-counts");
        for (word, reviews, echoes, archived) in [
            ("first", 0, 0, false),
            ("new", 0, 0, false),
            ("seen", 0, 2, false),
            ("close", 4, 0, false),
            ("hidden", 0, 0, true),
        ] {
            book.entries.insert(
                word.into(),
                Entry {
                    word: word.into(),
                    reviews,
                    echoes,
                    archived,
                    interval_days: 60.0,
                    ease: 2.5,
                    ..Entry::default()
                },
            );
        }
        assert_eq!(book.due_count(), 4);
        for (word, grade, expected) in [
            ("first", ReviewGrade::Good, (3, 1, 3, 0)),
            ("new", ReviewGrade::Again, (2, 0, 4, 0)),
            ("seen", ReviewGrade::Hard, (1, 0, 4, 0)),
            ("close", ReviewGrade::Easy, (0, 0, 3, 1)),
            ("close", ReviewGrade::Again, (0, 0, 4, 0)),
            ("hidden", ReviewGrade::Good, (0, 0, 4, 0)),
            ("first", ReviewGrade::Hard, (0, 0, 4, 0)),
        ] {
            let s = book.review_grade(word, grade).unwrap();
            assert_eq!(
                (s.due_count, s.new_count, s.learning_count, s.mastered_count),
                expected
            );
            assert_eq!(s.total_active, 4);
            assert_eq!(book.due_count(), s.due_count);
            assert_full_save(&book);
        }
        let stats = book.set_goal(25).unwrap();
        assert_eq!(
            (stats.daily_goal, stats.learning_count, stats.due_count),
            (25, 4, 0)
        );
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn cached_row_offsets_survive_growth_shrinkage_and_equal_lengths() {
        let mut entries = HashMap::new();
        for word in ["one", "two", "三", "four", "five"] {
            entries.insert(
                word.to_owned(),
                Entry {
                    word: word.into(),
                    ..Entry::default()
                },
            );
        }
        let ReviewCache::Ready(mut cache) =
            ReviewRows::build(&entries, b"[", REVIEW_CACHE_MAX_BYTES).unwrap()
        else {
            panic!("expected a small cache");
        };
        // Select by actual serialization position, independent of the map seed.
        let order: Vec<_> = entries.keys().cloned().collect();
        for note in ["\n\0\\\"entries\":[] 繁體 🐈", "x", "y", ""] {
            for i in [0, 4, 2, 1, 3] {
                let k = &order[i];
                entries.get_mut(k).unwrap().note = note.into();
                assert!(cache.refresh(k, &entries, REVIEW_CACHE_MAX_BYTES).unwrap());
                let mut expected =
                    serde_json::to_vec(&entries.values().collect::<Vec<_>>()).unwrap();
                assert_eq!(expected.pop(), Some(b']'));
                assert!(cache.blocks.concat() == expected);
                for (key, &i) in &cache.positions {
                    assert_eq!(
                        cache.blocks[i / REVIEW_BLOCK_ROWS][cache.spans[i].clone()],
                        serde_json::to_vec(&entries[key]).unwrap()
                    );
                }
            }
        }
    }

    #[test]
    fn cached_grades_preserve_exact_bytes_across_block_boundaries() {
        let (mut book, path) = persisted_lex("review-blocks");
        let n = REVIEW_BLOCK_ROWS;
        for i in 0..=2 * n {
            let word = format!("term{i}");
            book.entries.insert(
                word.clone(),
                Entry {
                    word,
                    note: "詞\n\"entries\":[] 🐈".into(),
                    ..Entry::default()
                },
            );
        }
        let order: Vec<_> = book.entries.keys().cloned().collect();
        // The first row has no sightings. The first populated row starts
        // another block and is re-encoded by a later grade.
        book.entries.get_mut(&order[n]).unwrap().sightings = [0, 9, 10, 99, 100, u64::MAX]
            .into_iter()
            .enumerate()
            .map(|(i, ts)| Sighting {
                sentence: format!("第{i}句 🐈\n\"quoted\" \\ \u{1f}"),
                app: "閱讀器 Reader".into(),
                ts,
            })
            .collect();
        book.grade_due(&order[1], ReviewGrade::Easy).unwrap();
        assert_full_save(&book);
        for i in [n - 1, n, 2 * n, 0, 2 * n - 1, n + 1] {
            let ReviewCache::Ready(cache) = &book.review_cache else {
                panic!("expected cached blocks");
            };
            assert_eq!(cache.blocks.len(), 3);
            let before = cache.blocks.clone();
            book.grade_due(&order[i], ReviewGrade::Again).unwrap();
            assert_full_save(&book);
            let ReviewCache::Ready(cache) = &book.review_cache else {
                panic!("cache dropped after rating");
            };
            for (j, (a, b)) in before.iter().zip(&cache.blocks).enumerate() {
                assert_eq!(a != b, j == i / n);
            }
        }
        book.set_goal(82).unwrap();
        assert_full_save(&book);
        let reopened = Lexicon::load_at(path.clone());
        assert_eq!(reopened.entries.len(), order.len());
        assert_eq!(reopened.entries[&order[2 * n]].lapses, 1);
        assert_eq!(reopened.daily_goal, 82);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn block_growth_and_large_scratch_respect_the_shared_budget() {
        let mut entries: HashMap<_, _> = (0..=REVIEW_BLOCK_ROWS)
            .map(|i| (format!("w{i}"), Entry::default()))
            .collect();
        let initial = entries
            .iter()
            .map(|(k, v)| k.len() + serde_json::to_vec(v).unwrap().len())
            .sum::<usize>();
        let budget = initial + 8192;
        let ReviewCache::Ready(mut cache) = ReviewRows::build(&entries, b"[", budget).unwrap()
        else {
            panic!("expected two blocks");
        };
        let keys: Vec<_> = entries.keys().cloned().collect();
        for (i, len) in [(0, 8192), (0, 3), (REVIEW_BLOCK_ROWS, 8189), (0, 0)] {
            let k = &keys[i];
            entries.get_mut(k).unwrap().note = "x".repeat(len);
            assert!(cache.refresh(k, &entries, budget).unwrap());
            let spare: usize = cache.blocks.iter().map(|b| b.capacity() - b.len()).sum();
            assert!(cache.bytes + spare + cache.scratch.capacity() <= budget);
            let mut expected = serde_json::to_vec(&entries.values().collect::<Vec<_>>()).unwrap();
            expected.pop();
            assert!(cache.blocks.concat() == expected);
        }
    }

    #[test]
    fn cached_row_budget_counts_keys_and_encoded_bytes_before_replacement() {
        let mut entries = HashMap::from([("字".to_owned(), Entry::default())]);
        let budget = "字".len() + serde_json::to_vec(&entries["字"]).unwrap().len();
        assert!(matches!(
            ReviewRows::build(&entries, b"[", budget - 1).unwrap(),
            ReviewCache::Oversized
        ));
        let ReviewCache::Ready(mut cache) = ReviewRows::build(&entries, b"[", budget).unwrap()
        else {
            panic!("exact fit should be cached");
        };
        let before = cache.blocks.clone();
        assert!(cache.refresh("字", &entries, budget).unwrap());
        entries.get_mut("字").unwrap().note.push('\n');
        assert!(!cache.refresh("字", &entries, budget).unwrap());
        assert!(!cache.refresh("missing", &entries, budget).unwrap());
        assert_eq!(cache.bytes, budget);
        assert_eq!(cache.blocks, before);
    }

    #[test]
    fn cached_goal_replaces_only_the_live_envelope_and_falls_back_on_prefix_change() {
        let (mut book, path) = persisted_lex("review-envelope");
        book.entries.insert(
            "one".into(),
            Entry {
                word: "one".into(),
                ..Entry::default()
            },
        );
        book.set_goal(9).unwrap();
        assert!(matches!(book.review_cache, ReviewCache::Cold));
        book.grade_due("one", ReviewGrade::Good).unwrap();
        book.daily_counts.insert("\"entries\":[]".into(), 12);
        book.set_goal(100).unwrap();
        assert_full_save(&book);
        book.daily_counts.clear();
        book.set_goal(5).unwrap();
        assert_full_save(&book);
        let ReviewCache::Ready(rows) = &mut book.review_cache else {
            panic!("expected the rating to warm the cache");
        };
        rows.blocks[0][0] = b'!';
        book.set_goal(10).unwrap();
        assert!(matches!(book.review_cache, ReviewCache::Cold));
        assert_full_save(&book);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn cached_grades_keep_edits_encounters_and_imports() {
        let (mut l, path) = persisted_lex("review-edits");
        l.add("alpha", "alpha\nword", None, "Reader").unwrap();
        l.add("beta", "beta\nword", None, "Reader").unwrap();
        let grade = |book: &mut Lexicon| {
            book.review_grade("alpha", ReviewGrade::Good).unwrap();
            assert_full_save(book);
        };
        grade(&mut l);
        l.update_entry("beta", "edited", "記", &["tag".into()], true, false).unwrap();
        grade(&mut l);
        assert_eq!(l.scan("I read beta today.", "Reader").len(), 1);
        grade(&mut l);
        wordbook::Batch::decode("word,meaning\ntake off,fly").unwrap().apply(&mut l).unwrap();
        grade(&mut l);
        l.remove("take off").unwrap();
        grade(&mut l);
        l.import_entries(["alpha", "other"].map(|w| Entry {
            word: w.into(), gloss: "new".into(), ..Entry::default()
        }).to_vec(), false);
        grade(&mut l);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn failed_cached_grade_cannot_leak_into_another_save() {
        let (mut l, path) = persisted_lex("cached-retry");
        for word in ["alpha", "beta", "gamma"] {
            l.entries.insert(word.into(), Entry { word: word.into(), ..Entry::default() });
        }
        l.grade_due("alpha", ReviewGrade::Hard).unwrap();
        let before = std::fs::read(&path).unwrap();
        let stats = l.echo_stats();
        l.path = path.join("impossible.json");
        assert_eq!(l.grade_due("beta", ReviewGrade::Easy).unwrap_err(), GradeError::Save);
        assert_eq!(l.review_events.as_ref().unwrap().len(), 1);
        assert!(matches!(l.review_cache, ReviewCache::Cold));
        assert_eq!(std::fs::read(&path).unwrap(), before);
        assert_eq!(l.due_count(), stats.due_count);
        assert_eq!(l.echo_stats().new_count, stats.new_count);
        assert_eq!(l.daily_counts.values().sum::<u32>(), 1);
        assert_eq!(l.best_streak, stats.best_streak);
        l.path = path.clone();
        l.grade_due("gamma", ReviewGrade::Again).unwrap();
        assert_full_save(&l);
        assert_eq!(Lexicon::load_at(path.clone()).entries["beta"].reviews, 0);
        let retried = l.grade_due("beta", ReviewGrade::Good).unwrap();
        assert_eq!(
            (retried.due_count, retried.new_count, retried.learning_count),
            (0, 0, 3)
        );
        assert_full_save(&l);
        assert_eq!(l.daily_counts.values().sum::<u32>(), 3);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn failed_cached_goal_preserves_the_last_grade_and_allows_retry() {
        let (mut book, path) = persisted_lex("cached-goal");
        book.entries.insert("alpha".into(), Entry { word: "alpha".into(), ..Entry::default() });
        book.grade_due("alpha", ReviewGrade::Good).unwrap();
        let before = std::fs::read(&path).unwrap();
        let flushed = book.last_flushed;
        assert_eq!(book.grade_due("alpha", ReviewGrade::Again).unwrap_err(), GradeError::Stale);
        assert!(matches!(book.review_cache, ReviewCache::Ready(_)));

        book.path = path.join("impossible.json");
        assert!(book.set_goal(41).is_err());
        assert_eq!(book.daily_goal, DEFAULT_GOAL);
        assert_eq!(book.last_flushed, flushed);
        assert!(matches!(book.review_cache, ReviewCache::Cold));
        assert_eq!(std::fs::read(&path).unwrap(), before);

        book.path = path.clone();
        book.set_goal(41).unwrap();
        assert_full_save(&book);
        let reopened = Lexicon::load_at(path.clone());
        assert_eq!(reopened.daily_goal, 41);
        assert_eq!(reopened.entries["alpha"].reviews, 1);
        assert_eq!(reopened.daily_counts.values().sum::<u32>(), 1);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn over_budget_ratings_fall_back_to_regular_saves() {
        let (mut l, path) = persisted_lex("review-budget");
        l.entries.insert("alpha".into(), Entry { word: "alpha".into(), ..Entry::default() });
        l.review_cache = ReviewRows::build(&l.entries, &[], 8).unwrap();
        l.grade_due("alpha", ReviewGrade::Again).unwrap();
        assert!(matches!(l.review_cache, ReviewCache::Oversized));
        assert_full_save(&l);
        l.set_goal(41).unwrap();
        assert!(matches!(l.review_cache, ReviewCache::Oversized));
        assert_full_save(&l);
        l.toggle_star("alpha").unwrap();
        assert!(matches!(l.review_cache, ReviewCache::Cold));
        l.review_grade("alpha", ReviewGrade::Easy).unwrap();
        assert!(matches!(l.review_cache, ReviewCache::Ready(_)));
        assert_full_save(&l);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn failed_review_write_preserves_pending_encounters_and_allows_retry() {
        let (mut l, path) = persisted_lex("retry");
        l.review_events = None;
        l.add("alpha", "alpha\nword", None, "Reader").unwrap();
        l.entries.get_mut("alpha").unwrap().due = 0;
        l.entries.get_mut("alpha").unwrap().encounters = 8;
        l.mark_dirty();
        let before = std::fs::read(&path).unwrap();
        let entry = serde_json::to_vec(&l.entries["alpha"]).unwrap();
        let flushed = l.last_flushed;
        // A real file cannot act as the parent directory, even for a privileged test user.
        l.path = path.join("impossible.json");
        assert_eq!(l.grade_due("alpha", ReviewGrade::Again).unwrap_err(), GradeError::Save);
        assert!(l.review_events.is_none());
        assert!(l.set_goal(30).is_err());
        assert_eq!(l.daily_goal, DEFAULT_GOAL);
        assert_eq!(l.best_streak, 0);
        assert!(l.daily_counts.is_empty());
        assert!(l.rated_day.is_none());
        assert_eq!(serde_json::to_vec(&l.entries["alpha"]).unwrap(), entry);
        assert_eq!(std::fs::read(&path).unwrap(), before);
        assert!(l.dirty);
        assert_eq!(l.last_flushed, flushed);
        l.path = path.clone();
        let stats = l.grade_due("alpha", ReviewGrade::Again).unwrap();
        assert_eq!(stats.today_reviewed, 1);
        assert!(!l.dirty);
        let loaded = Lexicon::load_at(path.clone());
        assert_eq!(loaded.entries["alpha"].reviews, 1);
        assert_eq!(loaded.entries["alpha"].lapses, 1);
        assert!(!loaded.review_events.as_ref().unwrap()[0].correct);
        assert_eq!(loaded.entries["alpha"].encounters, 8);
        assert_eq!(loaded.echo_stats().today_reviewed, 1);
        assert_eq!(loaded.best_streak, 1);
        assert!(loaded.review_round().cards.is_empty());
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn add_then_meet_again() {
        let mut l = lex();
        l.add("ubiquitous", "ubiquitous /juːˈbɪkwɪtəs/\nadj. 无处不在的", None, "Safari").unwrap();
        l.add("study", "study\nv. 学习", None, "Safari").unwrap();
        l.add("take off", "take off\nphr. 起飞", None, "Safari").unwrap();
        let hits = l.scan("Phones are Ubiquitous now. She studies hard. Planes take off.", "YouTube");
        let mut w: Vec<_> = hits.iter().map(|h| h.word.as_str()).collect();
        w.sort();
        assert_eq!(w, vec!["study", "take off", "ubiquitous"]);
        assert!(hits.iter().all(|h| h.encounters == 2));
        let e = &l.entries["ubiquitous"];
        assert_eq!(e.sightings.last().unwrap().sentence, "Phones are Ubiquitous now.");
        assert_eq!(e.gloss, "无处不在的");
    }
    #[test]
    fn gloss_prefers_context_line() {
        assert_eq!(extract_gloss("run /rʌn/\n【语境】经营（公司）\nv. 跑"), "经营（公司）");
    }
    #[test]
    fn echo_and_review() {
        let mut l = lex();
        l.add("leverage", "leverage\nv. 利用", None, "Safari").unwrap();
        // 刚加的词：不算自然复习
        assert!(!l.scan("We leverage AI.", "X")[0].echoed);
        let e = l.entries.get_mut("leverage").unwrap();
        e.added -= 2 * DAY;
        e.due = now() - 10;
        assert_eq!(l.due_count(), 1);
        let h = l.scan("They leveraged it.", "YouTube");
        assert!(h[0].echoed);
        assert_eq!(l.due_count(), 0);
        assert_eq!(l.entries["leverage"].stage, 1);
        // v0.6.4：忘了 → Again（间隔回 1 天、记一次 lapse）；记得 → Good
        let s = l.review("leverage", false).unwrap();
        assert_eq!(s.today_reviewed, 1);
        let e = &l.entries["leverage"];
        assert_eq!(e.lapses, 1);
        assert!((e.interval_days - 1.0).abs() < 1e-4);
        let s = l.review("leverage", true).unwrap();
        assert_eq!(s.today_reviewed, 2);
        let e = &l.entries["leverage"];
        // 第 2 次 Good → 3 天
        assert!((e.interval_days - 3.0).abs() < 1e-4);
        assert!(e.due >= now() + 3 * DAY - 5);
    }
    #[test]
    fn lemmas() {
        assert!(candidates("running").contains(&"run".to_string()));
        assert!(candidates("hoped").contains(&"hope".to_string()));
    }

    // ---------- v0.7.3：手动收词 ----------

    #[test]
    fn add_manual_validates_word() {
        let mut l = lex();
        // 空词 / 只有空白 / 剥完控制字符为空 → 拒
        assert!(l.add_manual("", "释义", "s", "Safari").is_err());
        assert!(l.add_manual("   ", "释义", "s", "Safari").is_err());
        assert!(l.add_manual("\x07\x01", "释义", "s", "Safari").is_err());
        // 超过 80 字符 → 拒；恰好 80 → 收
        assert!(l.add_manual(&"w".repeat(81), "释义", "s", "Safari").is_err());
        assert!(l.add_manual(&"w".repeat(80), "释义", "s", "Safari").is_ok());
    }

    #[test]
    fn add_manual_trims_and_stores_sighting() {
        let mut l = lex();
        let e = l
            .add_manual("  Take Off  ", "起飞；脱下", "The plane will take off soon.", "Safari")
            .unwrap();
        // 规范化进遇见本：小写、压缩空白
        assert_eq!(e.word, "take off");
        assert_eq!(e.gloss, "起飞；脱下");
        assert_eq!(e.encounters, 1);
        assert_eq!(e.sightings.len(), 1);
        assert_eq!(e.sightings[0].sentence, "The plane will take off soon.");
        assert_eq!(e.sightings[0].app, "Safari");
        // 没给完整释义的词条用一句话释义兜底 definition
        assert_eq!(e.definition, "起飞；脱下");
        // 再收一次：更新释义、遇见 +1、不新增词条、追一条遇见记录
        let e2 = l.add_manual("take off", "新释义", "It took off again.", "Books").unwrap();
        assert_eq!(e2.encounters, 2);
        assert_eq!(e2.gloss, "新释义");
        assert_eq!(e2.sightings.len(), 2);
        assert_eq!(l.entries.len(), 1);
        // 句子与词本身相同（单词直收）时不记遇见记录
        let e3 = l.add_manual("hello", "你好", "hello", "Safari").unwrap();
        assert!(e3.sightings.is_empty());
    }

    #[test]
    fn scan_sightings_stay_capped() {
        // v0.99.0 审计：字幕镜里同一个词被反复遇见，
        // sightings 只留最近 MAX_SIGHTINGS 条，lexicon.json 不无界膨胀
        let mut l = lex();
        l.add_manual("alpha", "甲", "first sighting of alpha.", "Safari").unwrap();
        for i in 0..50 {
            l.scan(&format!("alpha showed up again number {i} in this subtitle line"), "YouTube");
        }
        let e = &l.entries["alpha"];
        assert_eq!(e.sightings.len(), MAX_SIGHTINGS, "遇见记录必须有硬上限");
        // 挤出的是最旧的：留下的是最新几次遇见
        assert!(e.sightings.last().unwrap().sentence.contains("number 49"), "{:?}", e.sightings);
        assert!(e.sightings.iter().all(|s| s.app == "YouTube"));
        assert_eq!(e.encounters, 51);
    }

    #[test]
    fn add_manual_phrase_updates_phrase_index() {
        let mut l = lex();
        l.add_manual("take off", "起飞", "The plane will take off.", "Safari").unwrap();
        // 短语进了首词索引：屏幕上再次出现时能被认出来
        let hits = l.scan("watch it take off now", "YouTube");
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].word, "take off");
    }

    fn tmp_csv(name: &str) -> PathBuf {
        static N: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        std::env::temp_dir().join(format!(
            "glance-csv-test-{}-{}-{name}.csv",
            std::process::id(),
            N.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        ))
    }

    fn tmp_markdown(name: &str) -> PathBuf {
        static N: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        std::env::temp_dir().join(format!(
            "glance-markdown-test-{}-{}-{name}.md",
            std::process::id(),
            N.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        ))
    }

    #[test]
    fn mastered_json_preserves_visible_bytes_and_never_replaces_an_existing_file() {
        let path = tmp_csv("mastered").with_extension("json");
        let stem = path.file_stem().unwrap().to_str().unwrap();
        let second = path.with_file_name(format!("{stem}-2.json"));
        let third = path.with_file_name(format!("{stem}-3.json"));
        let json = r#"[
  {
    "word": "apple",
    "masteredAtUtc": "2025-01-04T06:07:08.000Z",
    "meaning": "蘋果 🍎",
    "note": "a, \"b\"\r\n第二行\t\\t"
  },
  {
    "word": "pear",
    "masteredAtUtc": null
  }
]
"#;
        let other = json.replace("pear", "plum");
        let last = json.replace("pear", "\u{85}");
        assert_eq!(export_mastered_json(&path, json).unwrap(), path);
        assert_eq!(export_mastered_json(&path, &other).unwrap(), second);
        assert_eq!(export_mastered_json(&path, &last).unwrap(), third);
        for (saved, expected) in [(path, json), (second, &other), (third, &last)] {
            assert_eq!(std::fs::read(&saved).unwrap(), expected.as_bytes());
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let mode = std::fs::metadata(&saved).unwrap().permissions().mode();
                assert_eq!(mode & 0o777, 0o600);
            }
            std::fs::remove_file(saved).unwrap();
        }
    }

    #[test]
    fn mastered_json_rejects_duplicate_fields_and_positional_rows_before_writing() {
        let path = tmp_csv("mastered-ambiguous").with_extension("json");
        let first = r#"{"word":"apple","masteredAtUtc":null}"#;
        for row in [
            r#"{"word":" ","word":"pear","masteredAtUtc":null}"#,
            r#"{"word":"pear","masteredAtUtc":1,"masteredAtUtc":null}"#,
            r#"{"word":"pear","masteredAtUtc":null,"meaning":"a","meaning":"b"}"#,
            r#"{"word":"pear","masteredAtUtc":null,"note":false,"n\u006fte":"ok"}"#,
            r#"["pear",null,"fruit","note"]"#,
        ] {
            let json = format!("[{first},{row}]\n");
            let error = export_mastered_json(&path, &json).unwrap_err();
            assert_eq!(error.kind(), std::io::ErrorKind::InvalidInput);
            assert!(!path.exists());
        }
    }

    #[test]
    fn mastered_json_rejects_empty_or_malformed_snapshots_before_writing() {
        let path = tmp_csv("mastered-invalid").with_extension("json");
        let row = r#"{"word":"apple","masteredAtUtc":null}"#;
        for invalid in [
            String::new(),
            "[]\n".to_owned(),
            format!("{row}\n"),
            format!("[{row}]\ntrailing\n"),
            format!("[{row}]"),
            format!("[{row},null]\n"),
            format!("[{row},{{\"word\":\" \\uFEFF　\",\"masteredAtUtc\":null}}]\n"),
            "[{\"word\":\"apple\"}]\n".to_owned(),
            "[{\"word\":1,\"masteredAtUtc\":null}]\n".to_owned(),
            "[{\"word\":\"apple\",\"masteredAtUtc\":5}]\n".to_owned(),
            "[{\"word\":\"apple\",\"masteredAtUtc\":null,\"note\":false}]\n".to_owned(),
            "[{\"word\":\"apple\",\"masteredAtUtc\":null,\"stage\":8}]\n".to_owned(),
        ] {
            let error = export_mastered_json(&path, &invalid).unwrap_err();
            assert_eq!(error.kind(), std::io::ErrorKind::InvalidInput);
            assert!(!path.exists());
        }
    }

    #[test]
    fn mastered_json_compact_preserves_one_line_bytes_and_never_replaces_an_existing_file() {
        let path = tmp_csv("mastered-compact").with_extension("json");
        let stem = path.file_stem().unwrap().to_str().unwrap();
        let second = path.with_file_name(format!("{stem}-2.json"));
        let json = r#"[{"word":"apple","masteredAtUtc":"2025-01-04T06:07:08.000Z","meaning":"蘋果 🍎","note":"a, \"b\"\r\n第二行\t\\t"},{"word":"pear","masteredAtUtc":null}]"#;
        let other = json.replace("pear", "plum");
        assert_eq!(export_mastered_json_compact(&path, json).unwrap(), path);
        assert_eq!(export_mastered_json_compact(&path, &other).unwrap(), second);
        for (saved, expected) in [(path, json), (second, &other)] {
            assert_eq!(std::fs::read(&saved).unwrap(), expected.as_bytes());
            assert!(!expected.ends_with('\n'));
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                assert_eq!(std::fs::metadata(&saved).unwrap().permissions().mode() & 0o777, 0o600);
            }
            std::fs::remove_file(saved).unwrap();
        }
    }

    #[test]
    fn mastered_json_compact_rejects_pretty_or_malformed_snapshots_before_writing() {
        let path = tmp_csv("mastered-compact-invalid").with_extension("json");
        let row = r#"{"word":"apple","masteredAtUtc":null}"#;
        for invalid in [
            String::new(),
            "[]".to_owned(),
            format!("[{row}]\n"),
            format!("[ {row} ]"),
            format!("[{row}] "),
            format!("[{row},null]"),
            format!("[{row},{{\"word\":\" \\uFEFF　\",\"masteredAtUtc\":null}}]"),
            "[{\"word\":\"apple\"}]".to_owned(),
            "[{\"word\":1,\"masteredAtUtc\":null}]".to_owned(),
            "[{\"word\":\"apple\",\"masteredAtUtc\":5}]".to_owned(),
            "[{\"word\":\"apple\",\"masteredAtUtc\":null,\"stage\":8}]".to_owned(),
            "[{\"word\":\"a\\u2028b\",\"masteredAtUtc\":null}]".to_owned(),
        ] {
            let error = export_mastered_json_compact(&path, &invalid).unwrap_err();
            assert_eq!(error.kind(), std::io::ErrorKind::InvalidInput);
            assert!(!path.exists());
        }
    }

    #[test]
    fn mastered_csv_preserves_visible_bytes_and_never_replaces_an_existing_file() {
        let path = tmp_csv("mastered");
        let header = "\u{feff}word,masteredAtUtc,meaning,note\r\n";
        let csv = format!("{header}\"apple\",\"\",\"蘋果, \"\"果\"\"\r\n梨\",\"'=1\r\n2\"\r\n");
        let double_bom = format!("\u{feff}{csv}");
        for invalid in [
            "",
            header,
            &double_bom,
            csv.trim_start_matches('\u{feff}'),
            csv.trim_end(),
        ] {
            assert!(export_mastered_csv(&path, invalid).is_err());
            assert!(!path.exists());
        }
        assert_eq!(export_mastered_csv(&path, &csv).unwrap(), path);
        let other = format!("{csv}\"pear\",\"\",\"\",\"\"\r\n");
        let next = export_mastered_csv(&path, &other).unwrap();
        assert_ne!(next, path);
        assert_eq!(std::fs::read(&path).unwrap(), csv.as_bytes());
        assert_eq!(std::fs::read(&next).unwrap(), other.as_bytes());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(&next).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
        std::fs::remove_file(path).unwrap();
        std::fs::remove_file(next).unwrap();
    }

    #[test]
    fn mastered_csv_rejects_incomplete_rows_before_creating_a_file() {
        let path = tmp_csv("mastered-incomplete");
        let header = "\u{feff}word,masteredAtUtc,meaning,note\r\n";
        for records in [
            "\"one\"\r\n",
            "\"apple\",\"\",\"quoted \"\"text\"\"\r\n",
            "\"apple\",\"\",\"\",\"\"\r\n\"pear\",\"\",\"\"\r\n",
            "\"apple\",\"\",\"\",\"\",\"extra\"\r\n",
            "\" \",\"\",\"\",\"\"\r\n",
        ] {
            let result = export_mastered_csv(&path, &format!("{header}{records}"));
            assert_eq!(result.unwrap_err().kind(), std::io::ErrorKind::InvalidInput);
            assert!(!path.exists());
        }
    }

    #[test]
    fn mastered_csv_rows_preserves_visible_bytes_and_never_replaces_an_existing_file() {
        let path = tmp_csv("mastered-rows");
        let rows = "\"apple\",\"2025-01-04T06:07:08.000Z\",\"蘋果, \"\"果\"\",\"memo\"\r\n\"pear\",\"\",\"\",\"\"\r\n";
        let other = rows.replace("pear", "plum");
        assert_eq!(export_mastered_csv_rows(&path, rows).unwrap(), path);
        let second = export_mastered_csv_rows(&path, &other).unwrap();
        let stem = path.file_stem().unwrap().to_str().unwrap();
        assert_eq!(second, path.with_file_name(format!("{stem}-2.csv")));
        assert_eq!(std::fs::read(&path).unwrap(), rows.as_bytes());
        assert_eq!(std::fs::read(&second).unwrap(), other.as_bytes());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&second).unwrap().permissions().mode() & 0o777, 0o600);
        }
        std::fs::remove_file(path).unwrap();
        std::fs::remove_file(second).unwrap();
    }

    #[test]
    fn mastered_csv_rows_rejects_header_bom_or_malformed_rows_before_writing() {
        let path = tmp_csv("mastered-rows-invalid");
        let header = "\u{feff}word,masteredAtUtc,meaning,note\r\n";
        for invalid in [
            "",
            header,
            "\u{feff}\"apple\",\"\",\"\",\"\"\r\n",
            "\"apple\",\"\",\"\",\"\"",
            "\"apple\",\"\",\"\"\r\n",
            "\" \" ,\"\",\"\",\"\"\r\n",
        ] {
            let error = export_mastered_csv_rows(&path, invalid).unwrap_err();
            assert_eq!(error.kind(), std::io::ErrorKind::InvalidInput);
            assert!(!path.exists());
        }
    }

    #[test]
    fn mastered_tsv_preserves_visible_bytes_and_never_replaces_an_existing_file() {
        let path = tmp_csv("mastered").with_extension("tsv");
        let header = "word\tmasteredAtUtc\tmeaning\tnote\n";
        let tsv = format!("{header}apple\t2025-01-04T06:07:08.000Z\t蘋果\\t🍎\t'=1\\r\\n\\\\t\n");
        let other = format!("{tsv}pear\t\t\t\n\u{85}\t\t\t\n");
        assert_eq!(export_mastered_tsv(&path, &tsv).unwrap(), path);
        let next = export_mastered_tsv(&path, &other).unwrap();
        let stem = path.file_stem().unwrap().to_str().unwrap();
        assert_eq!(next, path.with_file_name(format!("{stem}-2.tsv")));
        assert_eq!(std::fs::read(&path).unwrap(), tsv.as_bytes());
        assert_eq!(std::fs::read(&next).unwrap(), other.as_bytes());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(&next).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
        std::fs::remove_file(path).unwrap();
        std::fs::remove_file(next).unwrap();
    }

    #[test]
    fn mastered_tsv_rejects_empty_or_malformed_snapshots_before_writing() {
        let path = tmp_csv("mastered-invalid").with_extension("tsv");
        let header = "word\tmasteredAtUtc\tmeaning\tnote\n";
        for invalid in [
            String::new(),
            header.to_owned(),
            format!("{header}\n"),
            format!("\u{feff}{header}apple\t\t\t\n"),
            format!("{header}apple\t\t\t"),
            format!("{header} \t\t\t\n"),
            format!("{header} \u{feff}\u{3000}\t\t\t\n"),
            format!("{header}apple\t\t\t\n\u{feff}\t\t\t\n"),
            format!("{header}apple\t\t\t\npear\t\t\n"),
            format!("{header}apple\t\t\t\textra\n"),
            format!("{header}apple\t\t\tmemo\r\n"),
        ] {
            let error = export_mastered_tsv(&path, &invalid).unwrap_err();
            assert_eq!(error.kind(), std::io::ErrorKind::InvalidInput);
            assert!(!path.exists());
        }
    }

    #[test]
    fn mastered_plain_text_preserves_bytes_and_uses_the_next_available_name() {
        let dir = tmp_dir("mastered-plain-text");
        let path = dir.join("Glance-mastered.txt");
        let files = [
            ("Glance-mastered.txt", "ice cream\nA&B\n学習🍎\n"),
            ("Glance-mastered-2.txt", "=+a_*|<b>\ncafé\ncafé\n"),
            ("Glance-mastered-3.txt", "one  word\n"),
        ];
        for (name, text) in files {
            assert_eq!(
                export_mastered_plain_text(&path, text).unwrap(),
                dir.join(name)
            );
        }
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), files.len());
        for (name, text) in files {
            let saved = dir.join(name);
            assert_eq!(std::fs::read(&saved).unwrap(), text.as_bytes());
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let mode = std::fs::metadata(&saved).unwrap().permissions().mode();
                assert_eq!(mode & 0o777, 0o600);
            }
            std::fs::remove_file(saved).unwrap();
        }
        std::fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn mastered_plain_text_rejects_invalid_rows_before_creating_downloads() {
        let dir = tmp_dir("mastered-plain-text-invalid");
        let downloads = dir.join("Downloads");
        let path = downloads.join("Glance-mastered.txt");
        for invalid in [
            "",
            "\n",
            "word",
            "\u{feff}word\n",
            " word\n",
            "word \n",
            "one\n\nlast\n",
            "one\n\u{a0}\nlast\n",
            "one\ntwo\n\n",
            "word\r\n",
            "word\tmeaning\n",
            "a\0b\n",
            "a\u{85}b\n",
            "a\u{9f}b\n",
            "a\u{2028}b\n",
            "a\u{2029}b\n",
        ] {
            let error = export_mastered_plain_text(&path, invalid).unwrap_err();
            assert_eq!(error.kind(), std::io::ErrorKind::InvalidInput);
            assert!(!downloads.exists());
        }
        std::fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn mastered_markdown_list_preserves_grouped_and_flat_bytes_without_overwriting() {
        let path = tmp_markdown("mastered-list");
        let grouped = "## 今天 · 2025-01-04\n\n- **a\\*b** — 紅果\n  - A &amp; B\\.\n- **ant**\n\n## 掌握日期不詳\n\n- **🍑**\n";
        let flat = "- **a\\*b** — 紅果\n  - A &amp; B\\.\n- **ant**\n- **🍑**\n";
        let stem = path.file_stem().unwrap().to_str().unwrap();
        let second = path.with_file_name(format!("{stem}-2.md"));
        let third = path.with_file_name(format!("{stem}-3.md"));
        let files = [(&path, grouped), (&second, flat), (&third, "- **solo**\n")];
        for (expected, text) in files {
            assert_eq!(
                export_mastered_markdown_list(&path, text).unwrap(),
                *expected
            );
        }
        for (file, text) in files {
            assert_eq!(std::fs::read(file).unwrap(), text.as_bytes());
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                assert_eq!(
                    std::fs::metadata(file).unwrap().permissions().mode() & 0o777,
                    0o600
                );
            }
            std::fs::remove_file(file).unwrap();
        }
    }

    #[test]
    fn mastered_markdown_list_rejects_empty_or_malformed_snapshots_before_writing() {
        let path = tmp_markdown("mastered-list-invalid");
        for invalid in [
            "",
            "\n",
            "- **word**",
            "- ** **\n",
            "- **word** — \n",
            "- **word**\r\n",
            "  - orphan\n",
            "- **word**\n  - \n",
            "## Today\n\n",
            "## \n\n- **word**\n",
            "## Today\n\n- **word**\n\n## Yesterday\n\n  - orphan\n",
            "| word | masteredAtUtc | meaning | note |\n| --- | --- | --- | --- |\n",
        ] {
            let error = export_mastered_markdown_list(&path, invalid).unwrap_err();
            assert_eq!(error.kind(), std::io::ErrorKind::InvalidInput);
            assert!(!path.exists());
        }
    }

    #[test]
    fn mastered_markdown_preserves_visible_bytes_and_never_replaces_an_existing_file() {
        let path = tmp_markdown("mastered");
        let header = "| word | masteredAtUtc | meaning | note |\n| --- | --- | --- | --- |\n";
        let markdown = format!("{header}| apple | 2025-01-04T06:07:08.000Z | &quot;fruit&quot; | memo \\| one |\n");
        for invalid in ["", header, "| wrong | header |", &markdown[..markdown.len() - 1]] {
            assert!(export_mastered_markdown(&path, invalid).is_err());
            assert!(!path.exists());
        }
        assert_eq!(export_mastered_markdown(&path, &markdown).unwrap(), path);
        let other = format!("{header}| pear |  |  |  |\n");
        let next = export_mastered_markdown(&path, &other).unwrap();
        assert_ne!(next, path);
        assert_eq!(std::fs::read(&path).unwrap(), markdown.as_bytes());
        assert_eq!(std::fs::read(&next).unwrap(), other.as_bytes());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(&next).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
        std::fs::remove_file(path).unwrap();
        std::fs::remove_file(next).unwrap();
    }

    fn entry(word: &str, gloss: &str, definition: &str) -> Entry {
        Entry {
            word: word.into(),
            gloss: gloss.into(),
            definition: definition.into(),
            encounters: 3,
            sightings: vec![Sighting { sentence: "see it, here".into(), app: "Safari".into(), ts: 1 }],
            ..Default::default()
        }
    }

    #[test]
    fn csv_has_bom_and_rfc4180_quoting() {
        let mut l = lex();
        l.entries.insert("a".into(), entry("comma", "a, b \"quoted\"", "line1\nline2"));
        let p = tmp_csv("rfc");
        l.export_csv(&p).unwrap();
        let out = std::fs::read_to_string(&p).unwrap();
        let _ = std::fs::remove_file(&p);
        // Excel 打开中文需要 BOM
        assert!(out.starts_with('\u{feff}'), "missing BOM");
        assert!(out.starts_with("\u{feff}word,meaning,encounters,context,app,definition\n"));
        // 内部引号翻倍；逗号、换行留在引号字段里
        assert!(out.contains("\"a, b \"\"quoted\"\"\""), "{out}");
        assert!(out.contains("\"line1\nline2\""), "{out}");
        assert!(out.contains("\"see it, here\""), "{out}");
        assert!(out.contains("\"Safari\""), "{out}");
    }

    #[test]
    fn csv_neutralizes_formula_injection() {
        let mut l = lex();
        for (i, w) in ["=CMD|' /C calc'!A0", "+1+2", "-2+3", "@SUM(A1:A2)", "\t=1", "\r=2"].iter().enumerate() {
            l.entries.insert(i.to_string(), entry(w, "gloss", "def"));
        }
        let p = tmp_csv("inject");
        l.export_csv(&p).unwrap();
        let out = std::fs::read_to_string(&p).unwrap();
        let _ = std::fs::remove_file(&p);
        for cell in ["'=CMD", "'+1", "'-2", "'@SUM", "'\t=1", "'\r=2"] {
            assert!(out.contains(&format!("\"{cell}")), "missing neutralized cell {cell:?} in {out}");
        }
        // 行首字段不能以公式字符开头（引号内紧跟的是 '）
        for line in out.lines().skip(1) {
            assert!(!line.starts_with("\"=") && !line.starts_with("\"+") && !line.starts_with("\"-") && !line.starts_with("\"@"), "{line}");
        }
    }

    #[test]
    fn review_calendar_preserves_utf8_and_previous_downloads() {
        let path = tmp_csv("review-calendar").with_extension("ics");
        let header = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Glance//Review Calendar//EN\r\n";
        let event = concat!(
            "BEGIN:VEVENT\r\nUID:synthetic-1\r\nDTSTAMP:20240228T120000Z\r\n",
            "DTSTART;VALUE=DATE:20240229\r\nDTEND;VALUE=DATE:20240301\r\n",
            "SUMMARY:Glance · 3 個詞到期\r\nEND:VEVENT\r\n"
        );
        let calendar = |n| format!("{header}{}END:VCALENDAR\r\n", event.repeat(n));
        for invalid in [calendar(0), calendar(15), calendar(1).replace("\r\n", "\n")] {
            assert!(export_review_calendar_ics(&path, &invalid).is_err());
        }
        assert!(!path.exists());
        let original = calendar(1);
        let updated = original.replace("3 個詞到期", "4 words due");
        assert_eq!(export_review_calendar_ics(&path, &original).unwrap(), path);
        let next = export_review_calendar_ics(&path, &updated).unwrap();
        assert_ne!(next, path);
        assert_eq!(std::fs::read_to_string(&path).unwrap(), original);
        assert_eq!(std::fs::read_to_string(&next).unwrap(), updated);
        std::fs::remove_file(path).unwrap();
        std::fs::remove_file(next).unwrap();
    }

    #[test]
    fn review_stats_csv_is_private_numeric_localized_and_preserves_previous_downloads() {
        let path = tmp_csv("review-stats");
        let mut rows = vec![std::array::from_fn(|_| String::new()); 35];
        rows[0][0] = "時段（UTC）".into();
        rows[1] = ["Day", "2024-02-29", "2024-02-29", "15", "15", "已达标", "", "", ""].map(String::from);
        rows[31][3] = "128849018850".into();
        rows[34] = ["Change", "", "", "-7", "", "", "2", "", ""].map(String::from);
        assert!(export_review_stats_csv(&path, &rows[..34]).is_err());
        assert!(!path.exists());
        assert_eq!(export_review_stats_csv(&path, &rows).unwrap(), path);
        let original = std::fs::read_to_string(&path).unwrap();
        assert!(original.starts_with("\u{feff}\"時段（UTC）\","));
        assert_eq!(original.matches("\r\n").count(), 35);
        assert!(original.contains("\"Day\",\"2024-02-29\",\"2024-02-29\",15,15,\"已达标\","));
        assert!(original.contains(",128849018850,"));
        assert!(original.ends_with("\"Change\",\"\",\"\",-7,\"\",\"\",2,\"\",\"\"\r\n"));
        rows[0][0] = "A, \"B\"".into();
        rows[1][5] = "=1+2".into();
        let next = export_review_stats_csv(&path, &rows).unwrap();
        assert_ne!(next, path);
        assert_eq!(std::fs::read_to_string(&path).unwrap(), original);
        let csv = std::fs::read_to_string(&next).unwrap();
        assert!(csv.starts_with("\u{feff}\"A, \"\"B\"\"\","));
        assert!(csv.contains("\"'=1+2\""));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&next).unwrap().permissions().mode() & 0o777, 0o600);
        }
        std::fs::remove_file(path).unwrap();
        std::fs::remove_file(next).unwrap();
    }

    #[test]
    fn csv_mid_field_formula_chars_untouched() {
        // 只有字段首字符才触发注入防护，中间的 = 不加前缀
        assert_eq!(csv_cell("a=b"), "\"a=b\"");
        assert_eq!(csv_cell(""), "\"\"");
        assert_eq!(csv_cell("plain"), "\"plain\"");
        assert_eq!(csv_cell("=1"), "\"'=1\"");
        assert_eq!(csv_cell("  =1"), "\"  =1\""); // 前导空格后才是 =，原样（Excel 也不认）
    }

    // ---------- v0.6.3：词条 v2 / 节流写盘 / 备份恢复 / TSV ----------

    #[test]
    fn legacy_entry_without_v2_fields_deserializes() {
        // v0.4–v0.6.2 的 lexicon.json 没有 note/tags/starred/archived
        let json = r#"[{
            "word":"leverage","gloss":"利用","definition":"leverage\nv. 利用",
            "encounters":3,"added":100,"last_seen":200,
            "sightings":[{"sentence":"s","app":"Safari","ts":150}],
            "stage":2,"due":300,"reviews":1,"echoes":0
        }]"#;
        let list: Vec<Entry> = serde_json::from_str(json).unwrap();
        let e = &list[0];
        assert_eq!(e.word, "leverage");
        assert_eq!(e.note, "");
        assert!(e.tags.is_empty());
        assert!(!e.starred);
        assert!(!e.archived);
        assert_eq!(e.stage, 2);
    }

    #[test]
    fn normalize_tags_rules() {
        let tags = normalize_tags(&[" Rust ".into(), "rust".into(), "编程".into(), "".into(), "   ".into()]);
        assert_eq!(tags, vec!["rust", "编程"]);
        // 单个标签最多 24 字符
        let n = normalize_tags(&["t".repeat(40)]);
        assert_eq!(n[0].chars().count(), MAX_TAG_LEN);
        // 每词最多 10 个
        let many: Vec<String> = (0..15).map(|i| format!("tag{i}")).collect();
        assert_eq!(normalize_tags(&many).len(), MAX_TAGS);
        // 空输入 → 空
        assert!(normalize_tags(&[]).is_empty());
    }

    #[test]
    fn batch_tag_counts_distinct_changes_and_preserves_other_fields() {
        let mut book = lex();
        for word in ["one", "two", "full"] {
            book.add_manual(word, "meaning", "", "").unwrap();
        }
        let labels = (0..MAX_TAGS).map(|i| format!("tag{i}")).collect::<Vec<_>>();
        book.entries.get_mut("full").unwrap().tags = labels.clone();
        book.update_entry("one", "meaning", "note", &["first".into()], true, true).unwrap();
        book.entries.get_mut("two").unwrap().tags = vec!["test".into()];
        let before = serde_json::to_value(&book.entries).unwrap();
        let words = ["ONE", " one ", "two", "missing", "full"].map(String::from);
        for invalid in ["", "  ", "a,b", "a、b", "one；two", &"x".repeat(MAX_TAG_LEN + 1)] {
            assert!(matches!(book.batch_tag(&words, invalid, false), Err("lexTagInvalid")));
        }
        let report = book.batch_tag(&words, " Test ", false).unwrap();
        assert_eq!(report.changed, 1);
        assert_eq!(report.tags.len(), 3);
        assert_eq!(report.tags["one"], ["first", "test"]);
        assert_eq!(report.tags["full"], labels);
        assert_eq!(book.batch_tag(&words, "test", false).unwrap().changed, 0);
        assert_eq!(book.batch_tag(&words[..2], "test", true).unwrap().changed, 1);
        assert_eq!(serde_json::to_value(&book.entries).unwrap(), before);
        assert_eq!(book.batch_tag(&words, "test", true).unwrap().changed, 1);
        assert_eq!(book.batch_tag(&words, "test", true).unwrap().changed, 0);
    }

    #[test]
    fn batch_tag_rolls_back_the_whole_write_and_can_retry() {
        let (mut book, path) = persisted_lex("tag-retry");
        let words = ["one", "two"].map(String::from);
        for word in &words {
            book.add_manual(word, "meaning", "", "").unwrap();
        }
        book.mark_dirty();
        let before = std::fs::read(&path).unwrap();
        let flushed = book.last_flushed;
        book.path = path.join("impossible.json");
        assert_eq!(book.batch_tag(&words, "absent", true).unwrap().changed, 0);
        assert!(matches!(book.batch_tag(&words, "tag", false), Err("lexTagFailed")));
        assert!(book.entries.values().all(|e| e.tags.is_empty()));
        assert!(book.dirty);
        assert_eq!(book.last_flushed, flushed);
        assert_eq!(std::fs::read(&path).unwrap(), before);
        book.path = path.clone();
        assert_eq!(book.batch_tag(&words, "tag", false).unwrap().changed, 2);
        assert!(!book.dirty);
        let loaded = Lexicon::load_at(path.clone());
        assert_eq!(loaded.entries.len(), 2);
        assert!(loaded.entries.values().all(|e| e.tags == ["tag"]));
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn failed_delete_preserves_entry_index_and_pending_changes_for_retry() {
        let (mut book, path) = persisted_lex("delete-retry");
        book.add_manual("take off", "fly", "", "").unwrap();
        book.mark_dirty();
        let revision = book.word_revision;
        book.path = path.join("impossible.json");
        assert!(book.remove("TAKE OFF").is_err());
        assert_eq!(book.entries["take off"].gloss, "fly");
        assert_eq!(book.phrase_index["take"], ["take off"]);
        assert_eq!(book.word_revision, revision);
        assert!(book.dirty);
        book.path = path.clone();
        book.remove("take off").unwrap();
        assert!(book.entries.is_empty());
        assert!(book.phrase_index.is_empty());
        assert_eq!(book.word_revision, revision + 1);
        assert!(Lexicon::load_at(path.clone()).entries.is_empty());
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn update_and_toggles() {
        let mut l = lex();
        l.add("leverage", "leverage\nv. 利用", None, "Safari").unwrap();
        let e = l
            .update_entry("Leverage", "杠杆", "记法笔记", &["Finance".into(), " biz ".into()], true, false)
            .unwrap();
        assert_eq!(e.gloss, "杠杆");
        assert_eq!(e.note, "记法笔记");
        assert_eq!(e.tags, vec!["finance", "biz"]);
        assert!(e.starred && !e.archived);
        // 词不存在 → None，不造新词
        assert!(l.update_entry("ghost", "", "", &[], false, false).is_none());
        assert!(!l.entries.contains_key("ghost"));
        let e = l.toggle_star("leverage").unwrap();
        assert!(!e.starred);
        let e = l.toggle_archive("leverage").unwrap();
        assert!(e.archived);
        let e = l.toggle_archive("leverage").unwrap();
        assert!(!e.archived);
        assert!(l.toggle_star("ghost").is_none());
    }

    #[test]
    fn wordbook_and_bounded_queue_match_stable_full_sort() {
        let mut l = lex();
        assert!(l.list().is_empty());
        assert!(l.due(30).is_empty());
        for i in 0..257 {
            let mut e = entry(&format!("word-{i}"), "gloss", "definition");
            e.last_seen = (i * 23) % 17;
            e.due = if i % 7 == 0 { u64::MAX } else { (i * 11) % 5 };
            e.archived = i % 13 == 0;
            e.stage = (i % 10) as u8;
            l.entries.insert(e.word.clone(), e);
        }
        let mut all: Vec<_> = l.entries.values().cloned().collect();
        let mut due = all.clone();
        all.sort_by_key(|e| std::cmp::Reverse(e.last_seen));
        assert_eq!(
            serde_json::to_vec(&l.list()).unwrap(),
            serde_json::to_vec(&all).unwrap()
        );
        due.retain(|e| !e.archived && e.stage < 8 && e.due <= now());
        due.sort_by_key(|e| e.due);
        assert_eq!(l.due_count(), due.len());
        assert_eq!(l.echo_stats().due_count, due.len());
        for limit in [0, 1, 29, 30, 31, due.len(), usize::MAX] {
            let expected = &due[..limit.min(due.len())];
            assert_eq!(
                serde_json::to_vec(&l.due(limit)).unwrap(),
                serde_json::to_vec(expected).unwrap(),
                "limit={limit}"
            );
        }
    }

    #[test]
    fn archived_excluded_from_due_but_still_scanned() {
        let mut l = lex();
        l.add("leverage", "leverage\nv. 利用", None, "Safari").unwrap();
        l.entries.get_mut("leverage").unwrap().due = now() - 10;
        assert_eq!(l.due_count(), 1);
        assert_eq!(l.due(10).len(), 1);
        l.toggle_archive("leverage");
        assert_eq!(l.due_count(), 0);
        assert!(l.due(10).is_empty());
        // 归档的词仍然会在屏幕上被认出
        assert_eq!(l.scan("leverage it", "X").len(), 1);
        // 取消归档后回到回响队列
        l.toggle_archive("leverage");
        assert_eq!(l.due_count(), 1);
    }

    #[test]
    fn scan_dirty_throttle_writes_only_after_interval() {
        let (mut l, p) = persisted_lex("throttle");
        l.add("alpha", "alpha\nn. 甲", None, "Safari").unwrap();
        assert!(!l.dirty); // add 立即落盘
        let before = std::fs::read(&p).unwrap();
        // scan 命中只标脏；距上次写盘 <15s，flush_if_due 不写
        assert_eq!(l.scan("alpha beta", "X").len(), 1);
        assert!(l.dirty);
        assert!(!l.flush_if_due());
        assert!(l.dirty);
        assert_eq!(std::fs::read(&p).unwrap(), before, "间隔内磁盘应保持不变");
        // 越过间隔 → 真正落盘，计数进文件
        l.last_flushed = Some(Instant::now() - Duration::from_secs(20));
        assert!(l.flush_if_due());
        assert!(!l.dirty);
        assert_ne!(std::fs::read(&p).unwrap(), before);
        // flush_now：有脏数据总是写、写完清标记
        l.scan("alpha once more", "X");
        assert!(l.dirty);
        l.flush_now();
        assert!(!l.dirty);
        // 干净状态下 flush_now/flush_if_due 都是无操作
        assert!(!l.flush_if_due());
        l.flush_now();
        assert!(!l.dirty);
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn persistence_round_trip_v2_fields() {
        let (mut l, p) = persisted_lex("rt");
        l.add("delta", "delta\nn. 三角洲", None, "Safari").unwrap();
        l.update_entry("delta", "三角洲", "助记", &["geo".into()], true, true).unwrap();
        let l2 = Lexicon::load_at(p.clone());
        let e = &l2.entries["delta"];
        assert_eq!(e.note, "助记");
        assert_eq!(e.tags, vec!["geo"]);
        assert!(e.starred && e.archived);
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn tsv_cell_escapes_and_neutralizes() {
        assert_eq!(tsv_cell("a\tb"), "a b");
        assert_eq!(tsv_cell("a\rb"), "a b");
        assert_eq!(tsv_cell("line1\nline2"), "line1<br>line2");
        assert_eq!(tsv_cell("=1+2"), "'=1+2");
        assert_eq!(tsv_cell("+1"), "'+1");
        assert_eq!(tsv_cell("-1"), "'-1");
        assert_eq!(tsv_cell("@x"), "'@x");
        assert_eq!(tsv_cell(" plain"), " plain");
        assert_eq!(tsv_cell("a=b"), "a=b");
        assert_eq!(tsv_cell(" \t=2"), "'  =2");
        assert_eq!(tsv_cell("a\r\nb\0c"), "a<br>b c");
        assert_eq!(tsv_cell("#html:false"), "&#35;html:false");
        assert_eq!(tsv_cell("[sound:example.mp3]"), "&#91;sound:example.mp3]");
        assert_eq!(tsv_cell("'=literal"), "'=literal");
        assert_eq!(tsv_cell("\"<br>&\""), "&quot;&lt;br&gt;&amp;&quot;");
        assert_eq!(anki_tags(&["multi \tword".into(), "漢字".into()]), "multi_word 漢字");
        assert_eq!(anki_tags(&["=1".into()]), "'=1");
    }

    #[test]
    fn tsv_export_front_back_layout() {
        let (mut l, p) = persisted_lex("tsv");
        l.add("alpha", "alpha\nn. 甲", Some("I saw Alpha here.\nNext."), "Safari").unwrap();
        l.update_entry("alpha", "甲", "note\ttab", &["t1".into(), "t2".into()], false, false).unwrap();
        let exported = l.export_tsv(&p).unwrap();
        assert_ne!(exported, p);
        let out = std::fs::read_to_string(&exported).unwrap();
        let _ = std::fs::remove_file(exported);
        let _ = std::fs::remove_file(&p);
        let mut lines = out.lines();
        assert_eq!(lines.next(), Some("#separator:tab"));
        assert_eq!(lines.next(), Some("#html:true"));
        assert_eq!(lines.next(), Some("#tags column:3"));
        assert_eq!(lines.next(), Some("#columns:Front\tBack\tTags"));
        let cells: Vec<&str> = lines.next().unwrap().split('\t').collect();
        assert!(lines.next().is_none());
        assert_eq!(cells.len(), 3);
        assert!(cells[0].starts_with("alpha<br>"), "{}", cells[0]);
        assert!(cells[0].contains("______"), "{}", cells[0]);
        assert!(cells[1].contains("甲"));
        assert!(cells[1].contains("note tab"));
        assert!(cells[1].contains("#t1 #t2"));
        assert_eq!(cells[2], "t1 t2");
    }

    #[test]
    fn anki_tsv_preserves_records_and_escapes_user_html() {
        let (mut book, path) = persisted_lex("anki");
        book.add_manual("tea", "茶", "Tea & milk", "ExampleApp").unwrap();
        book.update_entry("tea", "茶", "\"<img>\r\nA\tB & C", &["hot drink".into()], false, true)
            .unwrap();
        book.entries.get_mut("tea").unwrap().last_seen = 1;
        book.entries.insert("hash".into(), Entry {
            word: "#sample".into(),
            definition: "\"例子\"\n<literal>".into(),
            last_seen: 2,
            ..Default::default()
        });
        let exported = book.export_tsv(&path).unwrap();
        let out = std::fs::read_to_string(&exported).unwrap();
        std::fs::remove_file(exported).unwrap();
        std::fs::remove_file(path).unwrap();
        let rows: Vec<_> = out.lines().filter(|line| !line.starts_with('#')).collect();
        assert_eq!(rows, [
            "&#35;sample\t&quot;例子&quot;<br>&lt;literal&gt;\t",
            "tea<br>______ &amp; milk\t茶<br>&quot;&lt;img&gt;<br>A B &amp; C<br>#hot drink\thot_drink",
        ]);
        assert!(book.entries["tea"].archived);
    }

    #[test]
    fn anki_tsv_options_omit_examples_notes_and_tags_without_changing_meaning() {
        let (mut book, path) = persisted_lex("anki-options");
        book.add_manual("tea", "茶", "Tea & milk", "ExampleApp").unwrap();
        book.update_entry("tea", "茶", "saved <note>", &["hot drink".into()], false, true)
            .unwrap();
        let options = AnkiExportOptions {
            include_examples: false,
            include_notes: false,
            include_tags: false,
        };
        let exported = book.export_tsv_with_options(&path, options).unwrap();
        let out = std::fs::read_to_string(&exported).unwrap();
        std::fs::remove_file(exported).unwrap();
        std::fs::remove_file(path).unwrap();
        let row = out.lines().find(|line| line.starts_with("tea\t")).unwrap();
        assert_eq!(row, "tea\t茶\t");
        assert!(!out.contains("Tea &amp; milk"));
        assert!(!out.contains("saved"));
        assert!(!out.contains("hot_drink"));
    }

    #[test]
    fn anki_empty_book_does_not_write_a_header_only_file() {
        let (book, path) = persisted_lex("anki-empty");
        let err = book.export_tsv(&path).unwrap_err();
        assert_eq!(err, wordbook::Error::Empty);
        assert_eq!(serde_json::to_string(&err).unwrap(), "\"empty\"");
        assert!(!path.exists());
    }

    #[test]
    fn anki_tsv_selected_words_are_unique_ordered_and_read_only() {
        let (mut book, path) = persisted_lex("anki-selected");
        for word in ["tea", "ice cream", "coffee"] {
            book.entries.insert(
                word.into(),
                Entry {
                    word: word.into(),
                    gloss: "dessert & drink".into(),
                    note: "saved <note>".into(),
                    tags: vec!["food".into(), "week one".into()],
                    starred: true,
                    archived: word == "tea",
                    stage: 3,
                    due: 123456,
                    reviews: 5,
                    interval_days: 7.0,
                    ..Default::default()
                },
            );
        }
        let before = serde_json::to_value(&book.entries).unwrap();
        for words in [vec![], vec!["missing".into()]] {
            assert_eq!(book.export_tsv_for_words(&path, &words).unwrap_err(), wordbook::Error::Empty);
            assert!(!path.exists());
        }
        let words = [" ICE   cream ", "missing", "Tea", "ice cream"].map(String::from);
        let exported = book.export_tsv_for_words(&path, &words).unwrap();
        let out = std::fs::read_to_string(&exported).unwrap();
        std::fs::remove_file(exported).unwrap();
        assert_eq!(out.lines().skip(3).collect::<Vec<_>>(), [
            "#columns:Front\tBack\tTags",
            "ice cream\tdessert &amp; drink<br>saved &lt;note&gt;<br>#food #week one\tfood week_one",
            "tea\tdessert &amp; drink<br>saved &lt;note&gt;<br>#food #week one\tfood week_one",
        ]);
        assert_eq!(serde_json::to_value(&book.entries).unwrap(), before);
    }

    #[test]
    fn anki_tsv_filters_one_tag_and_does_not_write_an_empty_file() {
        let (mut book, path) = persisted_lex("anki-tag");
        book.add_manual("river", "河流", "River", "Test").unwrap();
        book.update_entry("river", "河流", "", &["water".into(), "travel".into()], false, false).unwrap();
        book.add_manual("lake", "湖泊", "Lake", "Test").unwrap();
        book.update_entry("lake", "湖泊", "", &["water".into()], false, false).unwrap();
        book.add_manual("road", "道路", "Road", "Test").unwrap();
        book.update_entry("road", "道路", "", &["travel".into()], false, false).unwrap();
        let exported = book.export_tsv_for_tag(&path, " WATER ").unwrap();
        let out = std::fs::read_to_string(&exported).unwrap();
        std::fs::remove_file(&exported).unwrap();
        assert_eq!(out.lines().filter(|line| !line.starts_with('#')).count(), 2);
        assert!(out.contains("river"));
        assert!(out.contains("lake"));
        assert!(!out.contains("road"));
        let empty = path.with_file_name("anki-tag-empty.tsv");
        assert_eq!(book.export_tsv_for_tag(&empty, "missing").unwrap_err(), wordbook::Error::Empty);
        assert!(!empty.exists());
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn cloze_rejects_false_comparatives_and_keeps_inflections() {
        assert_eq!(cloze_blank("We cater for cats.", "cat"), "We cater for ______.");
        assert_eq!(cloze_blank("We cater.", "cat"), "We cater.");
        assert_eq!(cloze_blank("Only cats.", "cater"), "Only cats.");
        assert_eq!(cloze_blank("We cater.", "cats"), "We cater.");
        assert_eq!(cloze_blank("Cater for cats, CAT!", "cat"), "Cater for cats, ______!");
        for (word, form) in [("cat", "cats"), ("cat", "Cat’s"), ("study", "studied"),
            ("run", "running"), ("hope", "hoped"), ("fast", "faster"), ("big", "bigger")] {
            assert_eq!(cloze_blank(&format!("{form}."), word), "______.");
        }
    }

    #[test]
    fn cloze_blank_matches_ascii_case_insensitively() {
        assert_eq!(cloze_blank("A caterpillar met a CAT.", "cat"), "A caterpillar met a ______.");
        assert_eq!(cloze_blank("Cats scatter. ‘Cat’!", "cat"), "Cats scatter. ‘______’!");
        assert_eq!(cloze_blank("cat-like scatter cat2", "cat"), "cat-like scatter cat2");
        assert_eq!(cloze_blank("He was running.", "run"), "He was ______.");
        assert_eq!(cloze_blank("Take office. Take  off!", "take off"), "Take office. ______!");
        assert_eq!(cloze_blank("I saw Alpha here.", "alpha"), "I saw ______ here.");
        assert_eq!(cloze_blank("no match", "zebra"), "no match");
        // 中文句子里的英文词也能挖
        assert_eq!(cloze_blank("这个 leverage 很好", "leverage"), "这个 ______ 很好");
    }

    #[test]
    fn timestamp_utc_is_stable() {
        assert_eq!(timestamp_utc(0), "19700101-000000");
        assert_eq!(timestamp_utc(1_700_000_000), "20231114-221320");
        // 跨年/月末边界
        assert_eq!(timestamp_utc(951_782_400), "20000229-000000");
    }

    #[test]
    fn strip_secrets_removes_keys_but_keeps_hotkeys() {
        let mut v = serde_json::json!({
            "api_key": "sk-live",
            "hotkey_capture": "CommandOrControl+Shift+1",
            "hotkey_clipboard": "CommandOrControl+Shift+2",
            "hotkey_lens": "CommandOrControl+Shift+3",
            "model": "gpt-4o-mini",
            "profiles": [{"id": "default", "api_key": "sk-a", "model": "m"}, {"apiKey": "sk-b"}],
            "nested": {"token": "t", "password": "p", "other_secret": "s"}
        });
        strip_secrets(&mut v);
        assert!(v.get("api_key").is_none());
        assert!(v["profiles"][0].get("api_key").is_none());
        assert!(v["profiles"][1].get("apiKey").is_none());
        assert!(v["nested"].get("token").is_none());
        assert!(v["nested"].get("password").is_none());
        assert!(v["nested"].get("other_secret").is_none());
        // 快捷键与普通字段原样保留
        assert_eq!(v["hotkey_capture"], "CommandOrControl+Shift+1");
        assert_eq!(v["hotkey_lens"], "CommandOrControl+Shift+3");
        assert_eq!(v["model"], "gpt-4o-mini");
        // 序列化后的备份里搜不到任何 sk- 字样
        let s = serde_json::to_string(&v).unwrap();
        assert!(!s.contains("sk-"), "{s}");
    }

    #[test]
    fn backup_bundle_round_trip_and_parse() {
        let mut l = lex();
        l.add("alpha", "alpha\nn. 甲", None, "Safari").unwrap();
        let bundle = BackupBundle {
            app: "Glance".into(),
            version: "0.6.3".into(),
            exported_at: now(),
            schema_version: crate::storage::CURRENT_SCHEMA_VERSION,
            lexicon: l.list(),
            history: vec![],
            settings_safe: serde_json::json!({"model": "m"}),
        };
        let json = serde_json::to_string(&bundle).unwrap();
        let back = parse_backup(&json).unwrap();
        assert_eq!(back.lexicon.len(), 1);
        assert_eq!(back.lexicon[0].word, "alpha");
        assert_eq!(back.settings_safe["model"], "m");
        // 坏 JSON / 非 Glance 备份干净拒绝
        assert!(parse_backup("{ not json").is_err());
        assert!(parse_backup("{\"app\":\"OtherApp\"}").is_err());
        assert!(parse_backup("{}").is_err());
        assert!(parse_backup(r#"{"schema_version":99,"lexicon":[]}"#).is_err());
    }

    // ---------- v0.7.0：备份导入安全边界 ----------

    #[test]
    fn import_rejects_oversized_backups_cleanly() {
        // 原始 JSON 超 20MB：直接拒绝
        let big = format!("{{\"app\":\"Glance\",\"pad\":\"{}\"}}", "x".repeat(MAX_BACKUP_BYTES));
        let err = parse_backup(&big).unwrap_err();
        assert!(err.contains("太大"), "{err}");
        // 词条超 20,000：拒绝
        let many = (0..=MAX_IMPORT_ENTRIES)
            .map(|i| format!("{{\"word\":\"w{i}\"}}"))
            .collect::<Vec<_>>()
            .join(",");
        let err = parse_backup(&format!("{{\"app\":\"Glance\",\"lexicon\":[{many}]}}")).unwrap_err();
        assert!(err.contains("词条"), "{err}");
        // 历史超 5,000：拒绝
        let many = (0..=MAX_IMPORT_HISTORY)
            .map(|i| format!("{{\"source\":\"s{i}\",\"mode\":\"m\",\"ts\":{i}}}"))
            .collect::<Vec<_>>()
            .join(",");
        let err = parse_backup(&format!("{{\"app\":\"Glance\",\"history\":[{many}]}}")).unwrap_err();
        assert!(err.contains("历史"), "{err}");
        // 恰好在边界内：放行
        let ok = (0..MAX_IMPORT_ENTRIES)
            .map(|i| format!("{{\"word\":\"w{i}\"}}"))
            .collect::<Vec<_>>()
            .join(",");
        assert!(parse_backup(&format!("{{\"app\":\"Glance\",\"lexicon\":[{ok}]}}")).is_ok());
    }

    #[test]
    fn import_clamps_hostile_fields() {
        let mut l = lex();
        // 巨型字段 / 控制字符 / 超多 sightings / 超长标签：导入时收敛而非 OOM
        let json = format!(
            "{{\"app\":\"Glance\",\"lexicon\":[{{\"word\":\"{}\",\"gloss\":\"{}\",\"note\":\"{}\",\"definition\":\"{}\",\"tags\":[\"{}\"],\"sightings\":[{}]}}]}}",
            "w".repeat(9_999),
            "g".repeat(9_999),
            "n\\u0007".repeat(2_000),
            "d".repeat(100_000),
            "t".repeat(200),
            (0..99).map(|i| format!("{{\"sentence\":\"{}\",\"app\":\"{}\",\"ts\":{i}}}", "s".repeat(9_999), "a".repeat(9_999))).collect::<Vec<_>>().join(","),
        );
        let b = parse_backup(&json).unwrap();
        let e = &b.lexicon[0];
        assert_eq!(e.word.chars().count(), IMPORT_WORD_MAX);
        assert_eq!(e.gloss.chars().count(), IMPORT_GLOSS_MAX);
        assert_eq!(e.note.chars().count(), IMPORT_NOTE_MAX);
        assert_eq!(e.definition.chars().count(), IMPORT_DEF_MAX);
        assert_eq!(e.tags.len(), 1);
        assert_eq!(e.tags[0].chars().count(), MAX_TAG_LEN);
        assert_eq!(e.sightings.len(), MAX_SIGHTINGS);
        assert_eq!(e.sightings[0].sentence.chars().count(), IMPORT_SENTENCE_MAX);
        assert_eq!(e.sightings[0].app.chars().count(), IMPORT_APP_MAX);
        // 控制字符已剥除
        assert!(!e.note.chars().any(|c| c.is_control() && !matches!(c, '\n' | '\t')));
        // 导入现有遇见本：状态正常应用且不炸
        let (added, _) = l.import_entries(b.lexicon, true);
        assert_eq!(added, 1);
        assert_eq!(l.entries.len(), 1);
    }

    #[test]
    fn import_rejected_backup_never_mutates_state() {
        let mut l = lex();
        l.add("alpha", "alpha\nn. 甲", None, "Safari").unwrap();
        let before = l.list();
        // 超限备份解析失败 → 根本不会走到 import_entries，遇见本原样
        let many = (0..=MAX_IMPORT_ENTRIES)
            .map(|i| format!("{{\"word\":\"w{i}\"}}"))
            .collect::<Vec<_>>()
            .join(",");
        assert!(parse_backup(&format!("{{\"app\":\"Glance\",\"lexicon\":[{many}]}}")).is_err());
        assert_eq!(l.list().len(), before.len());
        assert_eq!(l.list()[0].word, "alpha");
    }

    #[test]
    fn full_backup_merge_keeps_repeat_queue_and_risk_with_the_longer_review_history() {
        fn backup(book: &Lexicon) -> String {
            serde_json::json!({"app": "Glance", "lexicon": book.list(), "history": []}).to_string()
        }
        let mut source = lex();
        source.entries.insert("lake".into(), Entry {
            word: "lake".into(), reviews: 4, last_seen: 100, ..Entry::default()
        });
        source.grade_due("lake", ReviewGrade::Again).unwrap();
        let (mut local, path) = persisted_lex("full-merge-training");
        local.import_entries(parse_backup(&backup(&source)).unwrap().lexicon, false);
        assert!(local.focused_book(ReviewFocus::Repeat).is_empty());

        // The second rating does not change last_seen. Only the consecutive
        // rule can flag this word, since lifetime misses are just 2 out of 6.
        source.grade_focused(ReviewFocus::Wrong, "lake", ReviewGrade::Again).unwrap();
        let missed = backup(&source);
        assert_eq!(local.import_entries(parse_backup(&missed).unwrap().lexicon, true), (0, 1));
        let mut local = Lexicon::load_at(path.clone());
        let lake = &local.entries["lake"];
        assert_eq!((lake.reviews, lake.lapses), (6, 2));
        assert_eq!(local.focused_book(ReviewFocus::Repeat).len(), 1, "second miss lost on full backup merge");
        assert_eq!(lake.miss_streak, 2);
        let risk = |book: &Lexicon| {
            let t = book.entries["lake"].due - DAY;
            serde_json::to_value(book.vocabulary_stats_at(t).retention).unwrap()["days"][1]["risk"].clone()
        };
        assert_eq!(risk(&local), 1);

        // The next correct answer clears the streak. Replaying the older
        // backup must not put the word back into training.
        let check = source.focused_round(ReviewFocus::Repeat).cards.remove(0).repeat.unwrap();
        source.grade_repeat("lake", ReviewGrade::Good, check).unwrap();
        local.import_entries(parse_backup(&backup(&source)).unwrap().lexicon, true);
        local.import_entries(parse_backup(&missed).unwrap().lexicon, true);
        let reopened = Lexicon::load_at(path.clone());
        let lake = &reopened.entries["lake"];
        assert_eq!((lake.reviews, lake.lapses, lake.miss_streak), (7, 2, 0));
        assert_eq!((lake.last_grade.as_str(), lake.correct_streak), ("good", 1));
        assert!(reopened.focused_book(ReviewFocus::Repeat).is_empty());
        assert_eq!(risk(&reopened), 0);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn import_merge_unions_and_replace_overwrites() {
        let (mut l, p) = persisted_lex("import");
        l.add("alpha", "alpha\nn. 甲", Some("old sight."), "Safari").unwrap();
        l.entries.get_mut("alpha").unwrap().encounters = 2;
        // 导入同一条：更多遇见 + 新句子 + 标签 + 星标
        let mut inc = l.entries["alpha"].clone();
        inc.encounters = 9;
        inc.last_seen += 100;
        inc.sightings.push(Sighting { sentence: "new sight.".into(), app: "X".into(), ts: 999 });
        inc.tags = vec!["T1".into()];
        inc.starred = true;
        let (added, updated) = l.import_entries(vec![inc], true);
        assert_eq!((added, updated), (0, 1));
        let e = &l.entries["alpha"];
        assert_eq!(e.encounters, 9);
        assert_eq!(e.sightings.len(), 2, "并集去重后的遇见记录");
        assert!(e.starred);
        assert_eq!(e.tags, vec!["t1"], "导入时标签也要归一化");
        // 新词条直接进来
        let mut fresh = entry("Beta", "b", "d");
        fresh.note = " 带空白 ".into();
        let (added, updated) = l.import_entries(vec![fresh], true);
        assert_eq!((added, updated), (1, 0));
        assert_eq!(l.entries["beta"].note, "带空白");
        // replace：整体覆盖
        let (added, updated) = l.import_entries(vec![entry("gamma", "g", "d")], false);
        assert_eq!((added, updated), (1, 0));
        assert_eq!(l.entries.len(), 1);
        assert!(l.entries.contains_key("gamma"));
        let _ = std::fs::remove_file(&p);
    }

    // ---------- v0.6.4：SM-2 四档评分 / 连续天数 / 学习统计 / 周报 ----------

    /// 两个浮点数近似相等
    fn af(a: f32, b: f32) -> bool {
        (a - b).abs() < 1e-4
    }

    #[test]
    fn legacy_entry_gets_sm2_defaults_and_seeds_interval() {
        // v0.4–v0.6.3 的词条没有 ease/interval_days/lapses
        let json = r#"{"word":"w","gloss":"g","definition":"d","encounters":2,
            "added":100,"last_seen":200,"sightings":[],"stage":3,"due":300,"reviews":2,"echoes":0}"#;
        let mut e: Entry = serde_json::from_str(json).unwrap();
        assert_eq!(e.ease, DEFAULT_EASE);
        assert_eq!(e.interval_days, 0.0);
        assert_eq!(e.lapses, 0);
        e.migrate_schedule();
        // stage 3 = 正在等 INTERVALS[3] = 7 天
        assert_eq!(e.interval_days, 7.0);
        // stage 0 的新词不播种，保持 interval 0 走「第一次复习」路线
        let mut fresh: Entry = serde_json::from_str(r#"{"word":"n","stage":0}"#).unwrap();
        fresh.migrate_schedule();
        assert_eq!(fresh.interval_days, 0.0);
        // 毕业的老词（stage 8）播 120 天
        let mut m: Entry = serde_json::from_str(r#"{"word":"m","stage":9}"#).unwrap();
        m.migrate_schedule();
        assert_eq!(m.interval_days, 120.0);
    }

    #[test]
    fn legacy_array_file_upgrades_to_envelope() {
        let (_l, p) = persisted_lex("v1file");
        let old = r#"[{"word":"legacy","gloss":"旧","definition":"d","encounters":2,
            "added":100,"last_seen":200,"sightings":[],"stage":3,"due":300,"reviews":2,"echoes":0}]"#;
        std::fs::write(&p, old).unwrap();
        let mut l = Lexicon::load_at(p.clone());
        let e = &l.entries["legacy"];
        assert_eq!(e.ease, 2.5);
        assert_eq!(e.interval_days, 7.0);
        assert_eq!(l.daily_goal, DEFAULT_GOAL);
        // load_at 已完成原有的版本迁移。读取统计不应写盘或猜测旧评分的日期。
        let migrated = std::fs::read(&p).unwrap();
        let stats = l.vocabulary_stats_at(300);
        assert_eq!((stats.daily_goal, stats.today.reviewed, stats.current_streak), (DEFAULT_GOAL, 0, 0));
        assert_eq!(stats.recent_reviews.map(|d| d.reviewed), [0; 7]);
        assert_eq!(stats.review_heatmap.map(|d| d.reviewed), [0; 30]);
        assert_eq!(stats.best_streak, 0);
        assert_eq!(std::fs::read(&p).unwrap(), migrated);
        l.set_goal(20).unwrap();
        let v: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&p).unwrap()).unwrap();
        assert!(v.get("entries").is_some(), "{v}");
        assert_eq!(v["daily_goal"], 20);
        assert_eq!(v["entries"][0]["ease"], 2.5);
        assert_eq!(v["entries"][0]["interval_days"], 7.0);
        let mut expected: serde_json::Value = serde_json::from_slice(&migrated).unwrap();
        expected["daily_goal"] = 20.into();
        assert_eq!(v, expected, "only the goal changes on disk");
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn sm2_good_progression() {
        let mut e = entry("w", "g", "d");
        // 第 1 次 Good → 1 天（ease 缺失按 2.5）
        let (ease, iv) = next_schedule(&e, ReviewGrade::Good);
        assert!(af(ease, 2.5) && af(iv, 1.0));
        // 第 2 次 Good → 3 天
        e.reviews = 1;
        e.ease = 2.5;
        e.interval_days = 1.0;
        assert!(af(next_schedule(&e, ReviewGrade::Good).1, 3.0));
        // 之后 prev * ease（与 prev+1 取大）
        e.reviews = 2;
        e.interval_days = 3.0;
        assert!(af(next_schedule(&e, ReviewGrade::Good).1, 7.5));
        // prev+1 保底：ease=1.3、prev=3 时 3.9 < 4 → 4
        e.reviews = 9;
        e.ease = 1.3;
        e.interval_days = 3.0;
        assert!(af(next_schedule(&e, ReviewGrade::Good).1, 4.0));
    }

    #[test]
    fn sm2_again_hard_easy() {
        let mut e = entry("w", "g", "d");
        e.reviews = 3;
        e.interval_days = 10.0;
        e.ease = 2.5;
        // Again：interval 回 1，ease -0.20（lapses 由 review_grade 记）
        let (ease, iv) = next_schedule(&e, ReviewGrade::Again);
        assert!(af(ease, 2.3) && af(iv, 1.0));
        // Hard：prev*1.2，ease -0.15
        let (ease, iv) = next_schedule(&e, ReviewGrade::Hard);
        assert!(af(ease, 2.35) && af(iv, 12.0));
        // Hard 保底 1：新词 prev=0 → 1.2
        e.reviews = 0;
        e.interval_days = 0.0;
        assert!(af(next_schedule(&e, ReviewGrade::Hard).1, 1.2));
        // Easy 首评 → 4 天；之后 prev*ease*1.3（与 prev+2 取大），ease +0.15
        e.reviews = 3;
        e.interval_days = 10.0;
        let (ease, iv) = next_schedule(&e, ReviewGrade::Easy);
        assert!(af(ease, 2.65) && af(iv, 32.5));
        e.reviews = 0;
        let (ease, iv) = next_schedule(&e, ReviewGrade::Easy);
        assert!(af(ease, 2.65) && af(iv, 4.0));
    }

    #[test]
    fn sm2_ease_clamps_and_interval_cap() {
        let mut e = entry("w", "g", "d");
        e.reviews = 9;
        e.interval_days = 5.0;
        // ease 下限 1.3
        e.ease = 1.35;
        assert!(af(next_schedule(&e, ReviewGrade::Again).0, 1.3));
        // ease 上限 3.0
        e.ease = 2.95;
        assert!(af(next_schedule(&e, ReviewGrade::Easy).0, 3.0));
        e.ease = 9.9;
        e.reviews = 2;
        e.interval_days = 2.0;
        assert!(af(next_schedule(&e, ReviewGrade::Good).0, 3.0));
        // ease 缺失当 2.5
        e.ease = 0.0;
        assert!(af(next_schedule(&e, ReviewGrade::Good).0, 2.5));
        // 间隔封顶 365
        e.ease = 2.5;
        e.reviews = 9;
        e.interval_days = 300.0;
        assert!(af(next_schedule(&e, ReviewGrade::Good).1, 365.0));
        assert!(af(next_schedule(&e, ReviewGrade::Easy).1, 365.0));
    }

    #[test]
    fn preview_intervals_matches_schedule() {
        let mut e = entry("w", "g", "d");
        e.reviews = 3;
        e.ease = 2.5;
        e.interval_days = 10.0;
        let p = preview_intervals(&e);
        assert_eq!(p.again, 1.0);
        assert_eq!(p.hard, 12.0);
        assert_eq!(p.good, 25.0); // 10*2.5
        assert_eq!(p.easy, 33.0); // round(32.5) → 33
        // 纯函数：不改动词条
        assert_eq!(e.interval_days, 10.0);
        assert_eq!(e.ease, 2.5);
        assert_eq!(e.reviews, 3);
        assert_eq!(e.lapses, 0);
    }

    #[test]
    fn review_grade_updates_entry_and_stats() {
        let mut l = lex();
        l.add("resilient", "resilient\nadj. 有韧性的", None, "Safari").unwrap();
        let s = l.review_grade("Resilient", ReviewGrade::Good).unwrap();
        assert_eq!(s.today_reviewed, 1);
        assert_eq!(s.current_streak, 1);
        assert_eq!(s.best_streak, 1);
        let e = &l.entries["resilient"];
        assert_eq!(e.reviews, 1);
        assert!(af(e.interval_days, 1.0));
        assert!(e.due >= now() + DAY - 5);
        assert_eq!(e.stage, 1);
        // Again → lapse + 间隔回 1 + ease 降
        let s = l.review_grade("resilient", ReviewGrade::Again).unwrap();
        let e = &l.entries["resilient"];
        assert_eq!(e.lapses, 1);
        assert!(af(e.interval_days, 1.0));
        assert!(af(e.ease, 2.3));
        assert_eq!(s.today_reviewed, 2); // 同一天累加
        // 词不存在 → None
        assert!(l.review_grade("ghost", ReviewGrade::Good).is_none());
        // 旧二值接口等价于 Good/Again
        l.review("resilient", true).unwrap();
        assert_eq!(l.entries["resilient"].reviews, 3);
        assert_eq!(l.entries["resilient"].lapses, 1);
        l.review("resilient", false).unwrap();
        assert_eq!(l.entries["resilient"].lapses, 2);
    }

    #[test]
    fn streak_current_best_gap_and_same_day() {
        let mut l = lex();
        let t0 = day_num(&day_key(now())).unwrap();
        // 前天、昨天各复习过，今天还没 → 连续 2（从今天前的缓冲数）
        l.daily_counts.insert(key_of_day_num(t0 - 1), 2);
        l.daily_counts.insert(key_of_day_num(t0 - 2), 1);
        assert_eq!(l.streak_ending(t0), 2);
        // 今天复习两次：计数累加、连续 3、best 3
        l.record_review_at(now());
        l.record_review_at(now());
        assert_eq!(l.daily_counts[&day_key(now())], 2);
        assert_eq!(l.streak_ending(t0), 3);
        assert_eq!(l.best_streak, 3);
        // 断档：今天 + 前天（昨天空缺）→ 连续 1
        let mut l2 = lex();
        l2.daily_counts.insert(key_of_day_num(t0 - 2), 5);
        l2.daily_counts.insert(key_of_day_num(t0), 1);
        assert_eq!(l2.streak_ending(t0), 1);
        // best_streak 是高水位线，断档后新起的小 streak 不把它拉下来
        l2.best_streak = 3;
        l2.record_review_at(now());
        assert_eq!(l2.best_streak, 3);
    }

    #[test]
    fn rated_day_uses_response_time_and_live_goal() {
        let mut l = lex();
        let midnight = day_num("2024-03-01").unwrap() as u64 * DAY;
        l.daily_counts.insert("2024-02-28".into(), 3);
        l.record_review_at(midnight - 60);
        let undo = l.record_review_at(midnight - 1);
        assert!(matches!(undo, DailyUndo::Increment { .. }));
        l.set_goal(42).unwrap();
        // The response can cross midnight or move back across it during sync.
        for (t, today, streak) in [
            (midnight - 1, 2, 2),
            (midnight, 0, 2),
            (midnight + DAY, 0, 0),
            (midnight - DAY - 1, 3, 1),
            (midnight - DAY, 2, 2),
        ] {
            let s = l.saved_stats_at(t);
            assert_eq!((s.today_reviewed, s.current_streak), (today, streak));
            assert_eq!((s.daily_goal, s.best_streak), (42, 2));
        }
        l.undo_review_day(undo);
        assert_eq!(l.progress_at(midnight - 1).today_reviewed, 1);
        l.record_review_at(midnight);
        assert_eq!(l.progress_at(midnight).current_streak, 3);
        l.record_review_at(midnight - 1);
        let s = l.saved_stats_at(midnight - 1);
        assert_eq!(
            (s.today_reviewed, s.current_streak, s.best_streak),
            (2, 2, 3)
        );
    }

    #[test]
    fn new_day_undo_restores_pruned_keys_and_best_streak() {
        let mut l = lex();
        let t = 20_000 * DAY;
        for ago in 1..=120 {
            l.daily_counts.insert(day_key(t - ago * DAY), 1);
        }
        l.daily_counts.insert(day_key(t), 0);
        l.daily_counts.insert("invalid".into(), 9);
        l.best_streak = 119;
        let before = l.daily_counts.clone();
        let undo = l.record_review_at(t);
        assert_eq!((l.daily_counts.len(), l.best_streak), (120, 121));
        assert!(!l.daily_counts.contains_key(&day_key(t - 120 * DAY)));
        l.undo_review_day(undo);
        assert!(l.streak_prefix.is_none());
        assert_eq!(l.daily_counts, before);
        assert_eq!(l.best_streak, 119);
        assert!(l.rated_day.is_none());

        l.record_review_at(t);
        l.record_review_at(t + 1);
        l.record_review_at(t + DAY);
        assert_eq!(l.daily_counts[&day_key(t)], 2);
        assert_eq!((l.daily_counts.len(), l.best_streak), (120, 122));
        assert!(!l.daily_counts.contains_key(&day_key(t - 119 * DAY)));
        let owned = LexiconData::<Entry> {
            schema_version: crate::storage::CURRENT_SCHEMA_VERSION,
            entries: vec![],
            daily_goal: l.daily_goal,
            interval_percent: l.interval_percent,
            daily_counts: l.daily_counts.clone(),
            review_decks: Vec::new(),
            focus_pending: Vec::new(),
            study_plans: l.study_plans.clone(),
            import_batches: None,
            dictations: None,
            spelling_races: Default::default(),
            collocation_scores: Default::default(),
            listening_scores: Default::default(),
            check_ins: l.check_ins.clone(),
            backlog_undo: None,
            streak_prefix: l.streak_prefix,
            best_streak: l.best_streak,
            review_events: l.review_events.clone(),
        };
        assert_eq!(
            serde_json::to_vec(&l.snapshot(Vec::<Entry>::new())).unwrap(),
            serde_json::to_vec(&owned).unwrap()
        );
    }

    #[test]
    fn daily_progress_never_wraps_a_saturated_imported_count() {
        let mut book = lex();
        let t = 20_000 * DAY;
        book.daily_counts.insert(day_key(t), u32::MAX);
        let undo = book.record_review_at(t);
        assert_eq!(book.progress_at(t).today_reviewed, u32::MAX);
        assert_eq!(book.progress_at(t).current_streak, 1);
        book.undo_review_day(undo);
        assert_eq!(book.progress_at(t).today_reviewed, u32::MAX);
        assert_eq!(book.progress_at(t + DAY).today_reviewed, 0);
    }

    #[test]
    fn daily_goal_and_long_streak_survive_pruning_reload_undo_and_a_gap() {
        let (mut book, path) = persisted_lex("long-streak");
        let start = day_num("2024-01-01").unwrap() as u64 * DAY;
        for day in 0..365 {
            book.record_review_at(start + day * DAY);
        }
        let today = start + 364 * DAY;
        for _ in 1..7 {
            book.record_review_at(today + 1);
        }
        book.set_goal(7).unwrap();
        let mut book = Lexicon::load_at(path.clone());
        assert_eq!(book.daily_counts.len(), 120);
        assert_eq!(book.best_streak, 365);
        let saved = book.today_queue_at(today).round.progress;
        let stats = book.vocabulary_stats_at(today);
        assert_eq!((stats.daily_goal, stats.current_streak), (7, 365));
        assert_eq!((stats.best_streak, stats.last_30.reviewed), (365, 36));
        assert_eq!(stats.review_heatmap[29].reviewed, 7);
        let waiting = book.vocabulary_stats_at(today + DAY);
        assert_eq!((waiting.best_streak, waiting.current_streak, waiting.review_heatmap[29].reviewed), (365, 365, 0));
        assert_eq!(stats.recent_reviews.map(|d| d.reviewed), [1, 1, 1, 1, 1, 1, 7]);
        assert_eq!(
            (saved.today_reviewed, saved.daily_goal, saved.current_streak),
            (7, 7, 365)
        );
        assert_eq!(book.progress_at(today + DAY).current_streak, 365);
        assert_eq!(book.progress_at(today + DAY).today_reviewed, 0);
        assert_eq!(book.progress_at(today + 2 * DAY).current_streak, 0);

        // Revisit a retained day, then cross midnight again.
        book.record_review_at(today - DAY);
        assert_eq!(book.progress_at(today - DAY).current_streak, 364);
        let undo = book.record_review_at(today + DAY);
        assert_eq!(book.progress_at(today + DAY).current_streak, 366);
        book.undo_review_day(undo);
        assert_eq!(book.progress_at(today).current_streak, 365);
        assert_eq!(book.best_streak, 365);
        book.record_review_at(today + 2 * DAY);
        book.set_goal(100).unwrap();
        let restarted = Lexicon::load_at(path.clone());
        let next = restarted.progress_at(today + 2 * DAY);
        assert_eq!(
            (next.today_reviewed, next.daily_goal, next.current_streak),
            (1, 100, 1)
        );
        assert_eq!(restarted.best_streak, 365);
        let stats = restarted.vocabulary_stats_at(today + 2 * DAY);
        assert_eq!((stats.best_streak, stats.current_streak), (365, 1));
        let old = restarted.vocabulary_stats_at(today + 200 * DAY);
        assert_eq!((old.best_streak, old.current_streak, old.last_30.reviewed), (365, 0, 0));
        assert!(restarted.streak_prefix.is_none());
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn revisiting_a_pruned_day_cannot_truncate_or_double_count_the_streak() {
        let mut book = lex();
        let today = 20_000 * DAY;
        for age in (0..365).rev() {
            book.record_review_at(today - age * DAY);
        }
        let boundary = today - KEEP_DAYS as u64 * DAY;
        book.record_review_at(boundary - DAY);
        assert_eq!(book.progress_at(boundary - DAY).current_streak, 244);
        book.record_review_at(boundary);
        assert_eq!(book.progress_at(boundary).current_streak, 245);
        assert_eq!(book.progress_at(today).current_streak, 365);
        book.record_review_at(today + DAY);
        assert_eq!(book.progress_at(today + DAY).current_streak, 366);
        assert_eq!(book.best_streak, 366);
        assert_eq!(book.daily_counts.len(), 120);
    }

    #[test]
    fn first_review_preserves_legacy_best_before_pruning_and_after_reload() {
        let (_, path) = persisted_lex("legacy-best");
        let raw = r#"{"entries":[],"daily_counts":{
            "2024-02-27":1,"2024-02-28":3,"2024-02-29":1,"2024-03-01":2,
            "2024-03-02":0,"2024-07-14":1}}"#;
        std::fs::write(&path, raw).unwrap();
        let mut book = Lexicon::load_at(path.clone());
        // Loading a pre-schema file may already have migrated its envelope.
        let loaded = std::fs::read(&path).unwrap();
        let t = day_num("2024-07-15").unwrap() as u64 * DAY;
        assert_eq!(book.best_streak, 0);
        assert_eq!(book.vocabulary_stats_at(t).best_streak, 4);

        let before = book.daily_counts.clone();
        let undo = book.record_review_at(t);
        assert_eq!(book.daily_counts.len(), 2);
        assert_eq!(book.best_streak, 4);
        book.undo_review_day(undo);
        assert_eq!(book.daily_counts, before);
        assert_eq!(book.best_streak, 0);
        assert_eq!(std::fs::read(&path).unwrap(), loaded);

        book.record_review_at(t);
        book.save_review(None).unwrap();
        let reloaded = Lexicon::load_at(path.clone());
        let stats = reloaded.vocabulary_stats_at(t);
        assert_eq!(reloaded.daily_counts.len(), 2);
        assert_eq!((reloaded.best_streak, stats.best_streak, stats.current_streak), (4, 4, 2));
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn daily_counts_pruned_to_recent_120_days() {
        let mut l = lex();
        let t0 = day_num(&day_key(now())).unwrap();
        l.daily_counts.insert(key_of_day_num(t0 - 130), 9);
        l.daily_counts.insert(key_of_day_num(t0 - 119), 9);
        l.record_review_at(now());
        assert!(l.daily_counts.contains_key(&key_of_day_num(t0 - 119)));
        assert!(!l.daily_counts.contains_key(&key_of_day_num(t0 - 130)));
    }

    #[test]
    fn day_key_round_trip() {
        assert_eq!(day_key(0), "1970-01-01");
        assert_eq!(day_num("1970-01-01"), Some(0));
        assert_eq!(day_num("bad"), None);
        assert_eq!(key_of_day_num(0), "1970-01-01");
        assert_eq!(day_key(1_700_000_000), "2023-11-14");
        assert_eq!(day_num("2023-11-14"), Some(1_700_000_000 / DAY as i64));
        // 闰日边界
        assert_eq!(day_num("2000-02-29"), Some(day_num("2000-03-01").unwrap() - 1));
    }

    #[test]
    fn echo_stats_classifies_mastery() {
        let mut l = lex();
        let mut m = entry("mature", "g", "d");
        m.stage = 8;
        m.reviews = 9;
        let mut le = entry("learning", "g", "d");
        le.reviews = 1;
        let n = entry("fresh", "g", "d");
        let mut a = entry("gone", "g", "d");
        a.archived = true;
        a.reviews = 5;
        for e in [m, le, n, a] {
            l.entries.insert(e.word.clone(), e);
        }
        let s = l.echo_stats();
        assert_eq!(s.mastered_count, 1);
        assert_eq!(s.learning_count, 1);
        assert_eq!(s.new_count, 1);
        assert_eq!(s.total_active, 3); // 归档不计入
        assert_eq!(s.daily_goal, DEFAULT_GOAL);
        // 自然遇见（echoes）也算「学习中」，不算新词
        let mut e2 = entry("echoed", "g", "d");
        e2.echoes = 2;
        l.entries.insert("echoed".into(), e2);
        let s = l.echo_stats();
        assert_eq!(s.learning_count, 2);
        assert_eq!(s.new_count, 1);
    }

    #[test]
    fn set_goal_clamps() {
        let mut l = lex();
        assert_eq!(l.set_goal(20).unwrap().daily_goal, 20);
        assert_eq!(l.set_goal(0).unwrap().daily_goal, GOAL_MIN);
        assert_eq!(l.set_goal(999).unwrap().daily_goal, GOAL_MAX);
    }

    #[test]
    fn study_stats_persist_round_trip() {
        let (mut l, p) = persisted_lex("stats");
        l.add("gamma", "gamma\nn. 伽马", None, "Safari").unwrap();
        l.set_goal(20).unwrap();
        l.review_grade("gamma", ReviewGrade::Good).unwrap();
        l.review_grade("gamma", ReviewGrade::Hard).unwrap();
        let l2 = Lexicon::load_at(p.clone());
        assert_eq!(l2.daily_goal, 20);
        assert_eq!(l2.daily_counts[&day_key(now())], 2);
        assert_eq!(l2.best_streak, 1);
        let e = &l2.entries["gamma"];
        assert!(e.interval_days > 0.0 && e.ease > 0.0);
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn weekly_report_tracks_saved_ratings_and_first_mastery() {
        let old = parse_lexicon_bytes(br#"[{"word":"older","stage":8}]"#).unwrap();
        assert!(old.review_events.is_none());
        assert_eq!(old.entries[0].mastered_at, 0);
        let (mut book, path) = persisted_lex("weekly");
        assert!(Lexicon::load_at(path.clone()).review_events.unwrap().is_empty());
        for (word, grade) in [
            ("alpha", ReviewGrade::Again), ("bravo", ReviewGrade::Hard),
            ("charlie", ReviewGrade::Good), ("delta", ReviewGrade::Easy),
        ] {
            book.entries.insert(word.into(), Entry {
                word: word.into(), stage: 7, interval_days: 60.0, reviews: 3,
                ..Entry::default()
            });
            book.mark_dirty();
            book.grade_due(word, grade).unwrap();
            assert_eq!(book.grade_due(word, grade).unwrap_err(), GradeError::Stale);
        }
        assert_full_save(&book);
        let loaded = Lexicon::load_at(path.clone());
        let events = loaded.weekly_stats().review_events.unwrap();
        assert_eq!(events.iter().map(|event| event.correct).collect::<Vec<_>>(),
            [false, true, true, true]);
        assert_eq!(loaded.daily_counts.values().sum::<u32>(), 4);
        assert_eq!(loaded.entries["alpha"].mastered_at, 0);
        assert_eq!(loaded.entries["bravo"].mastered_at, 0);
        assert_eq!(loaded.entries["charlie"].mastered_at, events[2].ts);
        assert_eq!(loaded.entries["delta"].mastered_at, events[3].ts);
        assert_eq!(loaded.echo_stats().mastered_count, 2);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn weekly_report_automatic_mastery_is_not_a_saved_rating() {
        let mut book = lex();
        book.entries.insert("alpha".into(), Entry {
            word: "alpha".into(), stage: 7, ..Entry::default()
        });
        book.scan("alpha appears again", "Reader");
        assert!(book.entries["alpha"].mastered());
        assert!(book.entries["alpha"].mastered_at > 0);
        assert!(book.weekly_stats().review_events.unwrap().is_empty());
        assert!(book.daily_counts.is_empty());
    }

    #[test]
    fn weekly_stats_aggregates_apps_and_words() {
        let mut l = lex();
        let t = now();
        let mut e1 = entry("alpha", "甲", "d");
        e1.added = t - 100; // 本周新收
        e1.last_seen = t;
        e1.sightings = vec![
            Sighting { sentence: "a in yt".into(), app: "YouTube".into(), ts: t - 30 },
            Sighting { sentence: "a again safari".into(), app: "Safari".into(), ts: t - 20 },
            Sighting { sentence: "a in safari".into(), app: "Safari".into(), ts: t - 10 },
        ];
        let mut e2 = entry("beta", "乙", "d");
        e2.added = t - 30 * DAY; // 老词
        e2.last_seen = t;
        e2.sightings = vec![
            Sighting { sentence: "b safari".into(), app: "Safari".into(), ts: t - 40 },
            Sighting { sentence: "b yt".into(), app: "YouTube".into(), ts: t - 50 },
            Sighting { sentence: "b 上个月".into(), app: "Old".into(), ts: t - 30 * DAY },
        ];
        let mut e3 = entry("old", "旧", "d");
        e3.added = t - 60 * DAY;
        e3.last_seen = t - 30 * DAY; // 本周没见过
        for e in [e1, e2, e3] {
            l.entries.insert(e.word.clone(), e);
        }
        l.daily_counts.insert(key_of_day_num(day_num(&day_key(t)).unwrap() - 1), 4);
        let r = l.weekly_stats();
        assert_eq!(r.week_words, 2);
        // alpha：3 sightings + 本周新收 1 = 4；beta：2 sightings = 2
        assert_eq!(r.encounters, 6);
        assert_eq!(r.fresh, 1);
        assert_eq!(r.reunions, 5);
        assert_eq!(r.reviews_week, 4);
        // top apps：Safari 3、YouTube 2（上周前的 Old 不算）
        assert_eq!(r.top_apps.len(), 2);
        assert_eq!(r.top_apps[0].app, "Safari");
        assert_eq!(r.top_apps[0].count, 3);
        assert_eq!(r.top_apps[1].app, "YouTube");
        // top words：alpha 第一，带最近一句
        assert_eq!(r.top_words[0].word, "alpha");
        assert_eq!(r.top_words[0].encounters, 4);
        assert_eq!(r.top_words[0].sentence, "a in safari");
        assert_eq!(r.top_words[1].word, "beta");
        assert_eq!(r.top_words.len(), 2);
    }

    // ---------- v0.7.1：短语索引 / O(词数) 扫描 ----------

    /// 0 → a, 25 → z, 26 → aa…（测试数据生成用：纯字母、零撞名）
    fn alpha(mut n: usize) -> String {
        n += 1;
        let mut s = Vec::new();
        while n > 0 {
            n -= 1;
            s.push((b'a' + (n % 26) as u8) as char);
            n /= 26;
        }
        s.iter().rev().collect()
    }

    #[test]
    fn phrase_index_stays_in_sync() {
        let mut l = lex();
        l.add("take off", "take off\nphr. 起飞", None, "Safari").unwrap();
        l.add("single", "single\nadj. 单个", None, "Safari").unwrap();
        // 单词不进索引；短语按规范化首词分桶
        assert!(!l.phrase_index.contains_key("single"));
        assert_eq!(l.phrase_index["take"], vec!["take off".to_string()]);
        // 删除短语 → 索引同步摘除（桶空即删）
        l.remove("take off").unwrap();
        assert!(!l.phrase_index.contains_key("take"));
        // 导入短语 → 索引同步补上，扫描可命中
        l.import_entries(vec![entry("break down", "g", "d")], true);
        assert_eq!(l.phrase_index["break"], vec!["break down".to_string()]);
        assert_eq!(l.scan("it will break down soon", "X").len(), 1);
        // 覆盖式导入（内部清空重建）→ 旧短语索引不残留
        l.import_entries(vec![entry("brand new", "g", "d")], false);
        assert!(!l.phrase_index.contains_key("break"));
        assert_eq!(l.phrase_index["brand"], vec!["brand new".to_string()]);
    }

    #[test]
    fn phrase_index_loads_from_disk() {
        let (mut l, p) = persisted_lex("idxload");
        l.add("take off", "take off\nphr. 起飞", None, "Safari").unwrap();
        let l2 = Lexicon::load_at(p.clone());
        assert_eq!(l2.phrase_index["take"], vec!["take off".to_string()]);
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn scan_5000_entries_correct_and_fast() {
        let mut l = lex();
        // 4,000 个单词 + 1,000 个多词短语（词名全字母，规模≈重度用户遇见本）
        for i in 0..4_000usize {
            let w = format!("w{}", alpha(i));
            l.entries.insert(w.clone(), entry(&w, "g", "d"));
        }
        for i in 0..1_000usize {
            let w = format!("p{} target", alpha(i));
            l.entries.insert(w.clone(), entry(&w, "g", "d"));
        }
        l.rebuild_index();
        assert_eq!(l.entries.len(), 5_000);
        assert_eq!(l.phrase_index.len(), 1_000);

        // 一段多句文本：埋一个单词 + 一个短语，其余全是干扰
        // （干扰词刻意避开 w 开头：词根还原后可能撞进 wXXX 词条名）
        let word = format!("w{}", alpha(1_234));
        let phrase = format!("p{} target", alpha(567));
        let text = format!(
            "First sentence talks about {word} casually. \
             Then the second line might {phrase} quite suddenly. \
             A final remark closes the paragraph cleanly."
        );
        let t = Instant::now();
        let hits = l.scan(&text, "Perf");
        let elapsed = t.elapsed();
        println!(
            "lexicon scan with 5,000 entries took {}µs",
            elapsed.as_micros()
        );
        let mut found: Vec<&str> = hits.iter().map(|h| h.word.as_str()).collect();
        found.sort_unstable();
        assert_eq!(found, vec![phrase.as_str(), word.as_str()]);
        // debug 构建下也必须远低于 50ms（旧版 O(词条数×文本长) 慢几个量级）
        assert!(elapsed < Duration::from_millis(50), "scan too slow: {elapsed:?}");
    }

    #[test]
    fn scan_phrase_match_parity() {
        let mut l = lex();
        l.entries.insert(
            "take off".into(),
            entry("take off", "起飞", "d"),
        );
        l.entries.insert(
            "take off guard".into(),
            entry("take off guard", "措手不及", "d"),
        );
        l.rebuild_index();
        // 长短语同时在桶内：两个都应命中（与旧 contains 语义一致）
        let hits = l.scan("They take off guard duties early.", "X");
        let mut w: Vec<&str> = hits.iter().map(|h| h.word.as_str()).collect();
        w.sort_unstable();
        assert_eq!(w, vec!["take off", "take off guard"]);
        // 词边界：take 单独出现不算短语；takeoff 连写也不算
        assert!(l.scan("take your time", "X").is_empty());
        assert!(l.scan("a takeoff roll", "X").is_empty());
    }

    // ---------- v0.8.5：schema_version 信封与 v0.4.1 无损迁移 ----------

    fn tmp_dir(name: &str) -> PathBuf {
        // 独立目录：留档断言不被共享 temp 目录里的其它文件污染
        let dir = std::env::temp_dir().join(format!(
            "glance-lex-test-{}-{name}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn bak_names(dir: &std::path::Path) -> Vec<String> {
        std::fs::read_dir(dir)
            .map(|rd| {
                rd.filter_map(|e| e.ok())
                    .map(|e| e.file_name().to_string_lossy().into_owned())
                    .filter(|n| n.ends_with(".bak"))
                    .collect()
            })
            .unwrap_or_default()
    }

    /// v0.4.1（git 69c9e4e）真实落盘格式：serde_json::to_vec(&Vec<Entry>)
    /// 写出的裸词条数组——没有 schema_version/note/tags/starred/archived/
    /// ease/interval_days/lapses，回响进度只有 stage + due。
    const V041_LEXICON: &str = concat!(
        r#"[{"word":"leverage","gloss":"利用","definition":"leverage /ˈlevərɪdʒ/\nv. 利用","#,
        r#""encounters":3,"added":1700000000,"last_seen":1700086400,"sightings":["#,
        r#"{"sentence":"We leverage AI daily.","app":"Safari","ts":1700050000},"#,
        r#"{"sentence":"Leverage it well.","app":"Books","ts":1700086400}],"#,
        r#""stage":2,"due":1700432000,"reviews":1,"echoes":2},"#,
        r#"{"word":"serendipity","gloss":"意外之喜","definition":"serendipity\nn. 意外之喜","#,
        r#""encounters":1,"added":1700010000,"last_seen":1700010000,"sightings":[],"#,
        r#""stage":0,"due":1700096000,"reviews":0,"echoes":0}]"#
    );

    #[test]
    fn v041_lexicon_array_migrates_to_v1_envelope_lossless() {
        let dir = tmp_dir("v041");
        let p = dir.join("lexicon.json");
        std::fs::write(&p, V041_LEXICON).unwrap();
        let l = Lexicon::load_at(p.clone());
        // 零数据丢失：每个词条、计数、遇见、释义原样保留
        assert_eq!(l.entries.len(), 2);
        let e = &l.entries["leverage"];
        assert_eq!(e.gloss, "利用");
        assert_eq!(e.definition, "leverage /ˈlevərɪdʒ/\nv. 利用");
        assert_eq!(e.encounters, 3);
        assert_eq!(e.added, 1700000000);
        assert_eq!(e.last_seen, 1700086400);
        assert_eq!(e.sightings.len(), 2);
        assert_eq!(e.sightings[0].sentence, "We leverage AI daily.");
        assert_eq!(e.sightings[0].app, "Safari");
        assert_eq!(e.sightings[1].ts, 1700086400);
        assert_eq!(e.stage, 2);
        assert_eq!(e.due, 1700432000);
        assert_eq!(e.reviews, 1);
        assert_eq!(e.echoes, 2);
        // stage→interval_days 播种：stage 2 对应旧间隔表 4 天
        assert!((e.interval_days - 4.0).abs() < 1e-4);
        assert!((e.ease - DEFAULT_EASE).abs() < 1e-4);
        let s = &l.entries["serendipity"];
        assert_eq!(s.gloss, "意外之喜");
        assert_eq!(s.encounters, 1);
        assert!(s.sightings.is_empty());
        assert_eq!(s.stage, 0);
        // 迁移前留档逐字节保留原件
        let bak = dir.join("lexicon.json.v0.pre-migrate.bak");
        assert_eq!(std::fs::read(&bak).unwrap(), V041_LEXICON.as_bytes());
        // 磁盘已重写成 v1 信封
        let disk: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&p).unwrap()).unwrap();
        assert_eq!(disk["schema_version"], 1);
        assert_eq!(disk["entries"].as_array().unwrap().len(), 2);
        assert_eq!(disk["daily_goal"], DEFAULT_GOAL);
        // 幂等：重载 v1 信封不再产生任何留档
        let l2 = Lexicon::load_at(p.clone());
        assert_eq!(l2.entries.len(), 2);
        let names = bak_names(&dir);
        assert_eq!(names.len(), 1, "{names:?}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn legacy_lexicon_bare_map_also_migrates() {
        let dir = tmp_dir("v0map");
        let p = dir.join("lexicon.json");
        // 更早的裸映射形态 {"<word>": Entry}：同样按 v0 升级
        let raw = r#"{"serendipity":{"word":"serendipity","gloss":"意外之喜","encounters":2,"stage":1,"sightings":[{"sentence":"s","app":"A","ts":9}]},"take off":{"gloss":"起飞","encounters":1}}"#;
        std::fs::write(&p, raw).unwrap();
        let l = Lexicon::load_at(p.clone());
        assert_eq!(l.entries.len(), 2);
        assert_eq!(l.entries["serendipity"].encounters, 2);
        assert_eq!(l.entries["serendipity"].sightings.len(), 1);
        // map key 兜底补齐缺失的 word
        assert_eq!(l.entries["take off"].word, "take off");
        assert_eq!(l.entries["take off"].gloss, "起飞");
        assert_eq!(
            std::fs::read(dir.join("lexicon.json.v0.pre-migrate.bak")).unwrap(),
            raw.as_bytes()
        );
        let disk: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&p).unwrap()).unwrap();
        assert_eq!(disk["schema_version"], 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn v064_envelope_without_version_migrates() {
        let dir = tmp_dir("v064");
        let p = dir.join("lexicon.json");
        // v0.6.4 信封：有 entries/daily_goal/daily_counts，但没有 schema_version
        let raw = r#"{"entries":[{"word":"alpha","gloss":"甲","encounters":5,"ease":2.6,"interval_days":7.0}],"daily_goal":20,"daily_counts":{"2024-05-01":3},"best_streak":7}"#;
        std::fs::write(&p, raw).unwrap();
        let l = Lexicon::load_at(p.clone());
        assert_eq!(l.entries.len(), 1);
        assert_eq!(l.entries["alpha"].gloss, "甲");
        assert!((l.entries["alpha"].interval_days - 7.0).abs() < 1e-4);
        assert_eq!(l.daily_goal, 20);
        assert_eq!(l.daily_counts["2024-05-01"], 3);
        assert_eq!(l.best_streak, 7);
        assert!(dir.join("lexicon.json.v0.pre-migrate.bak").exists());
        let disk: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&p).unwrap()).unwrap();
        assert_eq!(disk["schema_version"], 1);
        assert_eq!(disk["daily_goal"], 20);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn v1_lexicon_envelope_loads_without_backup() {
        let dir = tmp_dir("v1env");
        let p = dir.join("lexicon.json");
        std::fs::write(
            &p,
            r#"{"schema_version":1,"entries":[{"word":"x","gloss":"g"}],"daily_goal":15}"#,
        )
        .unwrap();
        let l = Lexicon::load_at(p.clone());
        assert_eq!(l.entries.len(), 1);
        assert!(bak_names(&dir).is_empty(), "v1 文件不应产生留档");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn future_schema_lexicon_snapshots_and_never_rewrites() {
        let dir = tmp_dir("v99");
        let p = dir.join("lexicon.json");
        let raw = r#"{"schema_version":99,"entries":[{"word":"future","gloss":"未来","encounters":4}],"next_gen_field":[1,2,3]}"#;
        std::fs::write(&p, raw).unwrap();
        let l = Lexicon::load_at(p.clone());
        // 尽力载入：认识的 entries 保留
        assert_eq!(l.entries.len(), 1);
        assert_eq!(l.entries["future"].gloss, "未来");
        assert_eq!(l.entries["future"].encounters, 4);
        // 原件绝不被回写降级 + .future-v99.bak 快照
        assert_eq!(std::fs::read(&p).unwrap(), raw.as_bytes());
        assert_eq!(
            std::fs::read(dir.join("lexicon.json.future-v99.bak")).unwrap(),
            raw.as_bytes()
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn backup_bundle_records_schema_version_and_imports_legacies() {
        // v0.8.5 导出的备份带 schema_version: 1
        let bundle = BackupBundle {
            app: "Glance".into(),
            version: "0.8.5".into(),
            exported_at: now(),
            schema_version: crate::storage::CURRENT_SCHEMA_VERSION,
            lexicon: vec![],
            history: vec![],
            settings_safe: serde_json::json!({}),
        };
        let json = serde_json::to_string(&bundle).unwrap();
        assert!(json.contains("\"schema_version\":1"), "{json}");
        let back = parse_backup(&json).unwrap();
        assert_eq!(back.schema_version, 1);
        // v0.6.3/v0.6.4 备份没有该字段：解析为 0，照样干净导入
        let legacy = r#"{"app":"Glance","version":"0.6.4","exported_at":1700000000,"lexicon":[{"word":"w","gloss":"g","stage":3,"sightings":[{"sentence":"s","app":"A","ts":1}]}],"history":[{"source":"s","result":"r","mode":"dict","app":"A","ts":2}],"settings_safe":{"model":"m"}}"#;
        let b = parse_backup(legacy).unwrap();
        assert_eq!(b.schema_version, 0);
        assert_eq!(b.lexicon.len(), 1);
        assert_eq!(b.lexicon[0].word, "w");
        assert_eq!(b.lexicon[0].stage, 3);
        assert_eq!(b.history.len(), 1);
        assert_eq!(b.history[0].source, "s");
        // 导入老备份的词条：stage→interval_days 播种照常生效
        let mut l = lex();
        let (added, _) = l.import_entries(b.lexicon, true);
        assert_eq!(added, 1);
        assert!((l.entries["w"].interval_days - 7.0).abs() < 1e-4);
    }
}
