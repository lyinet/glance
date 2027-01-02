// Glance 纯函数工具库：不碰 DOM，浏览器里挂 window.GlanceHelpers，Node 里可 require 来跑单测。
(function (root) {
  'use strict';

  const i18n = root.GlanceI18n || require('./i18n.js');
  const { msg } = i18n;

  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

  // parseFloat 的安全版：解析不出来就用 fallback，绝不返回 NaN
  function parseNumber(raw, fallback) {
    const n = parseFloat(raw);
    return Number.isFinite(n) ? n : fallback;
  }

  // 温度：非法/空输入回退 fallback，合法输入收敛到 0–2
  function parseTemperature(raw, fallback = 0.2) {
    return clamp(parseNumber(raw, fallback), 0, 2);
  }

  const ESCAPE_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ESCAPE_MAP[c]);

  // 状态栏/元信息行：丢掉空段，用 · 连接
  const joinStatus = (...parts) => parts.filter(Boolean).join(' · ');

  // ---------- 单词切分与词形 ----------
  const WORD_RE = /[A-Za-z][A-Za-z'’-]*/g;

  // 把原文切成「词 / 非词」片段，保留每个片段的起始偏移（点词查句要用）
  function wordTokens(text) {
    const parts = [];
    let last = 0;
    WORD_RE.lastIndex = 0;
    let m;
    while ((m = WORD_RE.exec(text))) {
      if (m.index > last) parts.push({ text: text.slice(last, m.index), word: false, start: last });
      parts.push({ text: m[0], word: true, start: m.index });
      last = m.index + m[0].length;
    }
    if (last < text.length) parts.push({ text: text.slice(last), word: false, start: last });
    return parts;
  }

  // 遇见本词形匹配（与后端一致）：给单词加一串可能的原形
  const suffixes = {
    s: ['s', 'es', 'ies'], d: ['ed', 'd', 'ied'], g: ['ing'], y: ['ly'], r: ['er'], t: ['est'],
  };
  function lemmas(t) {
    const forms = [t];
    const endings = suffixes[t[t.length - 1]];
    if (!endings || t.length < 4) return forms;
    // 只检查末字母相符的后缀。保留重叠候选的顺序，最后再补 e 和双写还原。
    let verb;
    for (const suffix of endings) {
      if (t.length - suffix.length < 3 || !t.endsWith(suffix)) continue;
      const stem = t.slice(0, -suffix.length);
      forms.push(suffix === 'ies' || suffix === 'ied' ? stem + 'y' : stem);
      if (suffix === 'ing' || suffix === 'ed') verb = stem;
    }
    if (verb) {
      forms.push(verb + 'e');
      if (verb.at(-1) === verb.at(-2)) forms.push(verb.slice(0, -1));
    }
    return forms;
  }

  // known 是遇见本词表（Set）
  const isKnownWord = (w, known) => lemmas(String(w).toLowerCase()).some((c) => known.has(c));

  // 某个字符偏移落在哪一句里
  function sentenceAt(text, offset) {
    const re = /[^.!?\n]+[.!?]*/g;
    // 长文点词时从附近的完整分句边界开始。句末也算上一句，不能从紧挨
    // offset 的标点串中间起步。附近没有安全边界时仍从头匹配。
    const lookback = 128;
    if (Number.isInteger(offset) && offset >= lookback && offset <= text.length) {
      const start = offset - lookback;
      const boundary = text.slice(start, offset).search(/\n|[.!?][^.!?]/);
      if (boundary >= 0) re.lastIndex = start + boundary + 1;
    }
    let m;
    while ((m = re.exec(text))) if (offset >= m.index && offset <= m.index + m[0].length) return m[0].trim();
    return text.trim();
  }

  // Lookup accepts loose stems. For cloze, stripping a bare -d would
  // hide wind for win (and vice versa). Keep these rules local to Echo.
  function clozeForms(t) {
    if (t.endsWith("'s")) return [t, t.slice(0, -2)];
    if (t.endsWith('d') && !t.endsWith('ed')) return [t];
    // Short CVC stems double the last consonant (big → bigger/biggest).
    // Reject cater → cat and forest → for on either side of the match.
    if (/^[b-df-hj-np-tv-z][aeiou][b-dfgklmnprstvz](?:er|est)$/.test(t)) return [t];
    const forms = lemmas(t);
    const doubled = t.match(/^([a-z]{2,})([b-df-hj-np-tv-z])\2(?:er|est)$/);
    if (doubled) forms.push(doubled[1] + doubled[2]);
    // lemmas requires three letters before the suffix, even when restoring y.
    if (/^[a-z][b-df-hj-np-tv-z]ie[ds]$/.test(t)) forms.push(t.slice(0, 2) + 'y');
    return forms;
  }

  // 只匹配完整词。先记下首个词形候选，整句都没有原词才使用它。
  function wordRangeIn(sentence, word) {
    const normalize = s => s.toLowerCase().replace(/’/g, "'");
    const target = normalize(String(word ?? '').trim()).replace(/\s+/g, ' ');
    if (!target) return null;
    // 保留原文的 UTF-16 偏移。引号不入词，内部撇号、连字符不拆词。
    const tokens = Array.from(sentence.matchAll(/[\p{L}\p{M}\p{N}_]+(?:['’‑-][\p{L}\p{M}\p{N}_]+)*/gu));
    const size = target.split(' ').length;
    const roots = new Set(clozeForms(target));
    let fallback = null;
    for (let i = 0; i + size <= tokens.length; i++) {
      const start = tokens[i].index;
      const last = tokens[i + size - 1];
      const end = last.index + last[0].length;
      const surface = normalize(sentence.slice(start, end)).replace(/\s+/g, ' ');
      if (surface === target) return [start, end];
      if (!fallback && size === 1 && clozeForms(surface).some(form => roots.has(form))) {
        fallback = [start, end];
      }
    }
    return fallback;
  }

  // 回响卡片挖空：拆成 [前文, 被遮住的词, 后文]，找不到返回 null
  function cloze(sentence, word) {
    const r = wordRangeIn(sentence, word);
    if (!r) return null;
    return [sentence.slice(0, r[0]), sentence.slice(r[0], r[1]), sentence.slice(r[1])];
  }

  // ---------- 时间 ----------
  function ago(ts, now = Date.now() / 1000) {
    const d = now - ts;
    if (d < 60) return msg('now');
    if (d < 3600) return msg('minutesAgo', { count: Math.floor(d / 60) });
    if (d < 86400) return msg('hoursAgo', { count: Math.floor(d / 3600) });
    if (d < 86400 * 30) return msg('daysAgo', { count: Math.floor(d / 86400) });
    return new Date(ts * 1000).toLocaleDateString(i18n.locale);
  }

  const todayStr = (d = new Date()) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  // ---------- 语言选项（与后端 config.rs 口径一致） ----------
  const OCR_LANGUAGE_CODES = ['auto', 'en-US', 'ja-JP', 'ko-KR', 'zh-Hans', 'zh-Hant', 'fr-FR', 'de-DE', 'es-ES'];
  const TARGET_LANGUAGE_CODES = ['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'auto'];

  const isValidOcrLanguage = (c) => OCR_LANGUAGE_CODES.includes(String(c || '').trim());
  const isValidTargetLang = (c) => TARGET_LANGUAGE_CODES.includes(String(c || '').trim());

  // OCR 语言表规范化：去空/去非法/去重；含 auto 或结果为空 → ['auto']
  function normalizeOcrLanguages(list) {
    const arr = Array.isArray(list) ? list : [list];
    const clean = arr.map((s) => String(s || '').trim()).filter((s) => s && isValidOcrLanguage(s));
    if (clean.includes('auto')) return ['auto'];
    return clean.length ? [...new Set(clean)] : ['auto'];
  }

  // 旧版/别名显示名 → 语言代码
  const TARGET_LANG_ALIASES = {
    '简体中文': 'zh-CN', 'zh': 'zh-CN', 'zh-hans': 'zh-CN', 'cn': 'zh-CN',
    '繁體中文': 'zh-TW', '繁体中文': 'zh-TW', '正體中文': 'zh-TW', 'zh-hant': 'zh-TW', 'zh-hk': 'zh-TW', 'zh-mo': 'zh-TW',
    'english': 'en', '英语': 'en', '英文': 'en', 'en-us': 'en', 'en-gb': 'en',
    '日本語': 'ja', '日语': 'ja', '日文': 'ja', 'japanese': 'ja', 'ja-jp': 'ja',
    '한국어': 'ko', '韩语': 'ko', '韩文': 'ko', 'korean': 'ko', 'ko-kr': 'ko',
    '中英自动互译': 'auto', '中英互译': 'auto', '自动互译': 'auto',
  };

  // 目标语言规范化：合法代码原样；显示名/别名映射；无法识别回退 zh-CN
  function normalizeTargetLang(code) {
    const t = String(code || '').trim();
    if (isValidTargetLang(t)) return t;
    return TARGET_LANG_ALIASES[t] || TARGET_LANG_ALIASES[t.toLowerCase()] || 'zh-CN';
  }

  // ---------- 模型方案与翻译风格（与后端 config.rs 口径一致） ----------

  // 一键预设：填接口地址 + 建议模型名
  const PROFILE_PRESETS = {
    openai: { name: 'OpenAI', base_url: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
    deepseek: { name: 'DeepSeek', base_url: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
    siliconflow: { get name() { return msg('siliconflow'); }, base_url: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen2.5-7B-Instruct' },
    ollama: { name: 'Ollama', base_url: 'http://localhost:11434/v1', model: 'qwen2.5:7b' },
  };

  // 翻译风格代码清单（设置页下拉的 value）
  const TRANSLATION_STYLES = ['balanced', 'literal', 'casual', 'technical', 'concise'];
  const TRANSLATION_STYLE_ALIASES = {
    '自然准确': 'balanced',
    '精准直译': 'literal', '直译': 'literal',
    '地道口语': 'casual', '口语': 'casual', '口语化': 'casual',
    '学术技术': 'technical', '学术': 'technical', '技术': 'technical',
    '简洁字幕': 'concise', '简洁': 'concise', '字幕': 'concise',
  };

  const isValidTranslationStyle = (s) => TRANSLATION_STYLES.includes(String(s || '').trim());
  const normalizeTranslationStyle = (s) => {
    const t = String(s || '').trim();
    return isValidTranslationStyle(t) ? t : TRANSLATION_STYLE_ALIASES[t] || 'balanced';
  };

  // 本机端点（Ollama / LM Studio）不要求 API Key；与后端 is_local_endpoint 口径一致
  function isLocalEndpoint(url) {
    try {
      const u = String(url || '').trim();
      const h = new URL(u.includes('://') ? u : `http://${u}`).hostname;
      if (h === 'localhost' || h.endsWith('.localhost') || h === '::1' || h === '[::1]') return true;
      // 127.0.0.0/8 整段 loopback：每个八位组都必须 ≤255
      const m = /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
      return !!m && m.slice(1).every((o) => +o <= 255);
    } catch {
      return false;
    }
  }

  // 远程接口必须有 Key，本机端点可留空
  const needsApiKey = (baseUrl) => !isLocalEndpoint(baseUrl);

  // 补充指令：剥控制字符、去首尾、最多 500 字（与后端 sanitize_custom_prompt 一致）
  const CUSTOM_PROMPT_MAX = 500;
  const sanitizeCustomPrompt = (s) =>
    String(s || '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim().slice(0, CUSTOM_PROMPT_MAX);

  // 新方案 id：稳定唯一，不参与显示
  const newProfileId = () => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

  // ---------- 字幕镜偏好（与后端 config.rs 口径一致） ----------
  const LENS_FONT_SIZE = { min: 14, max: 36, def: 22 };
  const LENS_INTERVAL = { min: 300, max: 3000, def: 800 };
  const LENS_OPACITY = { min: 0.45, max: 1, def: 0.9 };
  // 透明度循环档位（低到高排：点一下往下一档走）
  const LENS_OPACITY_STEPS = [1, 0.9, 0.75, 0.6, 0.45];

  const normalizeLensFontSize = (n) => clamp(Math.round(parseNumber(n, LENS_FONT_SIZE.def)), LENS_FONT_SIZE.min, LENS_FONT_SIZE.max);
  const normalizeLensInterval = (n) => clamp(Math.round(parseNumber(n, LENS_INTERVAL.def)), LENS_INTERVAL.min, LENS_INTERVAL.max);
  const normalizeLensOpacity = (n) => clamp(parseNumber(n, LENS_OPACITY.def), LENS_OPACITY.min, LENS_OPACITY.max);

  // 透明度循环：档位内走到下一档；不在档位里的值先归一回最亮
  function nextLensOpacity(current) {
    const i = LENS_OPACITY_STEPS.findIndex((v) => Math.abs(v - current) < 0.01);
    return i < 0 ? LENS_OPACITY_STEPS[0] : LENS_OPACITY_STEPS[(i + 1) % LENS_OPACITY_STEPS.length];
  }

  // ---------- 遇见本 v2：筛选 / 排序 / 标签（与后端 lexicon.rs 口径一致） ----------
  const TAG_MAX_COUNT = 10;
  const TAG_MAX_LEN = 24;

  // 「逗号分隔」输入 → 规范化标签数组：trim、小写、去重（保序）、≤24 字符、≤10 个。
  // Existing stored labels can contain a separator. Protect those labels while
  // serializing an unchanged editor value so a save does not split them.
  function parseTagsInput(s, preserve = []) {
    let raw = String(s || '');
    const protectedTags = normalizeTags(preserve)
      .filter(tag => /[,，、;；]/.test(tag))
      .sort((a, b) => b.length - a.length);
    protectedTags.forEach((tag, index) => {
      raw = raw.split(tag).join(`\u0000${index}\u0000`);
    });
    const parts = raw.split(/[,，、;；]/).map(part => part.replace(/\u0000(\d+)\u0000/g,
      (_, index) => protectedTags[Number(index)] || ''));
    return normalizeTags(parts);
  }

  // Mirror normalize_tags for stored arrays without splitting a tag on punctuation.
  function normalizeTags(values) {
    const out = [];
    for (const raw of values || []) {
      const t = [...raw.trim().toLowerCase()].slice(0, TAG_MAX_LEN).join('');
      if (t && !out.includes(t)) out.push(t);
      if (out.length >= TAG_MAX_COUNT) break;
    }
    return out;
  }

  // A normalized tag cannot be whitespace. The empty string already means all tags.
  const UNTAGGED = ' ';

  // 遇见本里出现过的全部标签（排序后的去重清单，喂给标签筛选下拉）
  function lexiconAllTags(entries, { includeUntagged = false } = {}) {
    const tags = new Set();
    let hasUntagged = false;
    for (const e of entries) {
      const labels = normalizeTags(e.tags);
      if (!labels.length) hasUntagged = true;
      for (const tag of labels) tags.add(tag);
    }
    const names = [...tags].sort((a, b) => a.localeCompare(b));
    if (includeUntagged && hasUntagged) names.push(UNTAGGED);
    return names;
  }

  function hasReviewDate(e) {
    return !e.archived && (e.stage ?? 0) < SRS_INTERVALS.length &&
      Number.isSafeInteger(e.due) && e.due >= 0;
  }

  // 词条过滤：filter = all | starred | due | archived；tag 精确匹配；
  // query 搜 word/gloss/definition/note/tags
  function lexiconFilterEntries(entries, { query = '', filter = 'all', tag = '', now = Date.now() / 1000 } = {}) {
    const q = String(query || '').trim().toLowerCase();
    return entries.filter((e) => {
      if (filter === 'starred' && !e.starred) return false;
      if (filter === 'due' && (!hasReviewDate(e) || e.due > now)) return false;
      if (filter === 'archived' && !e.archived) return false;
      if (tag) {
        const tags = normalizeTags(e.tags);
        if (tag === UNTAGGED ? tags.length : !tags.includes(tag)) return false;
      }
      if (!q) return true;
      return (
        (e.word || '').includes(q) ||
        (e.gloss || '').includes(q) ||
        (e.definition || '').toLowerCase().includes(q) ||
        (e.note || '').toLowerCase().includes(q) ||
        (e.tags || []).some((t) => t.includes(q))
      );
    });
  }

  // Count the other date choices before applying the selected one. The rest
  // of this week overlaps today and, except on Sunday, tomorrow.
  function lexiconDueMatches(entries, status = 'all', nowMs = Date.now()) {
    const now = new Date(nowMs);
    const midnight = offset => new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset).getTime() / 1000;
    const today = midnight(0), tomorrow = midnight(1), afterTomorrow = midnight(2);
    const nextMonday = midnight(8 - (now.getDay() || 7));
    const counts = { all: entries.length, overdue: 0, today: 0, tomorrow: 0, week: 0 };
    const matches = status === 'all' ? entries : [];
    let hasUpcoming = false;
    for (const e of entries) {
      if (!hasReviewDate(e)) continue;
      if (e.due >= today) hasUpcoming = true;
      const day = e.due < today ? 'overdue'
        : e.due < tomorrow ? 'today' : e.due < afterTomorrow ? 'tomorrow' : null;
      const inWeek = e.due >= today && e.due < nextMonday;
      if (day) counts[day]++;
      if (inWeek) counts.week++;
      if (status === day || (status === 'week' && inWeek)) matches.push(e);
    }
    return { matches, counts, hasUpcoming };
  }

  // 排序：recent 最近遇见 / frequent 遇见最多 / alpha 字母序（不改原数组）
  function lexiconSortEntries(entries, sort) {
    const list = entries.slice();
    if (sort === 'frequent') list.sort((a, b) => b.encounters - a.encounters || b.last_seen - a.last_seen);
    else if (sort === 'alpha') list.sort((a, b) => (a.word || '').localeCompare(b.word || ''));
    else list.sort((a, b) => b.last_seen - a.last_seen);
    return list;
  }

  // Group the already filtered wordbook snapshot. A multi-tag entry belongs to
  // each matching group so the view never hides one of its labels.
  function groupLexiconByTag(entries) {
    const groups = new Map();
    for (const entry of entries) {
      const tags = normalizeTags(entry.tags);
      for (const tag of tags.length ? tags : ['']) {
        if (!groups.has(tag)) groups.set(tag, []);
        groups.get(tag).push(entry);
      }
    }
    return [...groups.entries()]
      .sort(([a], [b]) => !a ? 1 : !b ? -1 : a.localeCompare(b))
      .map(([tag, groupEntries]) => ({ tag, entries: lexiconSortEntries(groupEntries, 'alpha') }));
  }

  // Due is part of active. A tag's share of mastered words uses the full
  // filtered list, while accuracy weights each saved rating equally.
  function tagMasteryRows({ tags, untagged }, sort = 'total') {
    if (!tags || typeof tags !== 'object' || Array.isArray(tags) || !untagged) return [];
    const rows = [];
    for (const [tag, counts] of [...Object.entries(tags), [UNTAGGED, untagged]]) {
      // Never show or copy a partial table from an older or inconsistent snapshot.
      const { active, due, mastered, archived, reviews, correct } = counts || {};
      if (![active, due, mastered, archived, reviews, correct].every(n => Number.isSafeInteger(n) && n >= 0) ||
          due > active || correct > reviews) return [];
      const total = active + mastered + archived;
      if (!Number.isSafeInteger(total)) return [];
      if (!total) continue;
      rows.push({
        tag, total, due, mastered, mastery: mastered / total,
        accuracy: reviews ? correct / reviews : null,
      });
    }
    return rows.sort((a, b) => b[sort] - a[sort] ||
      Number(a.tag === UNTAGGED) - Number(b.tag === UNTAGGED) || a.tag.localeCompare(b.tag));
  }

  // Match Entry::mastered and ReviewCounts::tally, independently of due dates and wordbook filters.
  function masteredEntries(entries) {
    return lexiconSortEntries(entries.filter(e => !e.archived && e.stage >= SRS_INTERVALS.length), 'alpha');
  }

  function searchMastered(entries, query = '') {
    const q = query.trim().toLowerCase();
    return q ? entries.filter(e => [e.word, e.gloss, e.definition]
      .some(value => typeof value === 'string' && value.toLowerCase().includes(q))) : entries;
  }

  function masteredText(value) {
    return typeof value === 'string' ? value.trim() : '';
  }

  function masteredMeaning(entry) {
    return masteredText(entry.gloss) || masteredText(entry.definition);
  }

  const MASTERED_INITIALS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

  const MASTERED_SORTS = ['recent', 'earliest', 'alpha'];
  const masteredWordCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

  function masteredWordCompare(a, b) {
    const left = typeof a?.word === 'string' ? a.word : '';
    const right = typeof b?.word === 'string' ? b.word : '';
    return masteredWordCollator.compare(left, right) || left.localeCompare(right);
  }

  function masteredTimestamp(entry) {
    const value = entry?.mastered_at;
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }

  // Keep unknown dates last. The decorated copy makes equal records deterministic
  // without changing the source array or relying on sort stability.
  function masteredSortEntries(entries, sort = 'recent') {
    const mode = MASTERED_SORTS.includes(sort) ? sort : 'recent';
    return (Array.isArray(entries) ? entries : []).map((entry, index) => ({ entry, index }))
      .sort((a, b) => {
        if (mode !== 'alpha') {
          const left = masteredTimestamp(a.entry), right = masteredTimestamp(b.entry);
          if (left === null || right === null) {
            if (left !== right) return left === null ? 1 : -1;
          } else if (left !== right) {
            return mode === 'earliest' ? left - right : right - left;
          }
        }
        return masteredWordCompare(a.entry, b.entry) || a.index - b.index;
      })
      .map(({ entry }) => entry);
  }

  function masteredLengthBand(word) {
    const letters = word.match(/\p{L}/gu)?.length ?? 0;
    return letters <= 4 ? 'short' : letters <= 8 ? 'medium' : 'long';
  }

  // Entries already match the search. Each group ignores only its own selection.
  function masteredRangeMatches(entries, range = 'all', nowMs = Date.now(), initial = 'all', completeness = 'all', wordLength = 'all') {
    const { startMs, endMs } = localWeekWindow(nowMs);
    const now = new Date(nowMs);
    const monthStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29).getTime();
    const counts = { all: 0, week: 0, month: 0 };
    const initialCounts = { all: 0 };
    const completenessCounts = { all: 0, meaning: 0, note: 0, neither: 0 };
    const lengthCounts = { all: 0, short: 0, medium: 0, long: 0 };
    let rangeCount = 0, initialCount = 0;
    for (const letter of MASTERED_INITIALS) initialCounts[letter] = 0;
    const matches = entries.filter(entry => {
      const ts = entry.mastered_at;
      const word = masteredText(entry.word);
      const letter = word.match(/^[a-z]/i)?.[0].toUpperCase();
      const inInitial = initial === 'all' || initial === letter;
      const band = masteredLengthBand(word);
      const inLength = wordLength === 'all' || wordLength === band;
      const inMonth = Number.isSafeInteger(ts) && ts > 0 && ts * 1000 >= monthStart && ts * 1000 < endMs;
      const inWeek = inMonth && ts * 1000 >= startMs;
      const inRange = range === 'all' || (range === 'month' && inMonth) || (range === 'week' && inWeek);
      const hasMeaning = !!masteredMeaning(entry);
      const hasNote = !!masteredText(entry.note);
      const neither = !hasMeaning && !hasNote;
      const inCompleteness = completeness === 'all' || (completeness === 'meaning' && hasMeaning)
        || (completeness === 'note' && hasNote) || (completeness === 'neither' && neither);
      // Empty states follow the controls in order, independent of later choices.
      if (inRange) rangeCount++;
      if (inRange && inInitial) initialCount++;
      if (inInitial && inCompleteness && inLength) {
        counts.all++;
        if (inMonth) counts.month++;
        if (inWeek) counts.week++;
      }
      if (inRange && inCompleteness && inLength) {
        initialCounts.all++;
        if (letter) initialCounts[letter]++;
      }
      if (inRange && inInitial && inLength) {
        completenessCounts.all++;
        if (hasMeaning) completenessCounts.meaning++;
        if (hasNote) completenessCounts.note++;
        if (neither) completenessCounts.neither++;
      }
      if (inRange && inInitial && inCompleteness) {
        lengthCounts.all++;
        lengthCounts[band]++;
        return inLength;
      }
      return false;
    });
    return { matches, counts, initialCounts, completenessCounts, lengthCounts, rangeCount, initialCount, endMs };
  }

  // Preserve the supplied word order inside each local calendar day.
  function groupMasteredByDay(entries, nowMs = Date.now(), sort = 'recent') {
    const now = new Date(nowMs);
    const today = now.setHours(0, 0, 0, 0);
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime();
    const days = new Map();
    for (const entry of entries) {
      const ts = entry.mastered_at;
      const midnight = Number.isSafeInteger(ts) && ts > 0
        ? new Date(ts * 1000).setHours(0, 0, 0, 0) : NaN;
      // Legacy entries have no recorded transition. Keep them together after all dated days.
      const day = Number.isFinite(midnight) ? midnight : -Infinity;
      if (!days.has(day)) days.set(day, []);
      days.get(day).push(entry);
    }
    const compareDays = sort === 'earliest'
      ? ([a], [b]) => a === -Infinity ? 1 : b === -Infinity ? -1 : a - b
      : ([a], [b]) => b - a;
    return [...days].sort(compareDays).map(([day, entries]) => ({
      date: day === -Infinity ? null : localDayKey(day),
      relative: day === today ? 'today' : day === yesterday ? 'yesterday' : null,
      entries,
    }));
  }

  // One visible word per line. Never drop a row or let a word create extra rows.
  function masteredPlainText(entries) {
    if (!Array.isArray(entries) || !entries.length) return '';
    const lines = [];
    for (const entry of entries) {
      if (typeof entry?.word !== 'string') return '';
      const word = entry.word.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').trim();
      if (!word) return '';
      lines.push(word);
    }
    return lines.join('\n') + '\n';
  }

  // Keep each field on one line. Escape Markdown punctuation before inserting HTML entities.
  function markdownText(value) {
    const line = (value || '').replace(/[\x00-\x1f\x7f\u0085\u2028\u2029]+/g, ' ').trim();
    return escapeHtml(line.replace(/[\\`*_{}\[\]()#+.!|~^$=:@-]/g, '\\$&'));
  }

  // Callers escape free text with markdownText before formatting the table.
  function markdownTable(headers, rows) {
    return [headers, headers.map(() => '---'), ...rows]
      .map(row => '| ' + row.join(' | ') + ' |').join('\n');
  }

  function masteredMarkdown(entries, { includeTags = false, includeDetails = true } = {}) {
    const lines = [];
    for (const e of entries) {
      const gloss = markdownText(e.gloss);
      const definition = markdownText(e.definition);
      const meaning = gloss || definition;
      const tags = includeTags ? (e.tags || []).map(markdownText).filter(Boolean).map(t => ' #' + t).join('') : '';
      lines.push('- **' + markdownText(e.word) + '**' + (meaning ? ' — ' + meaning : '') + tags);
      if (!includeDetails) continue;
      const details = new Set([definition, ...(e.sightings || []).map(s => markdownText(s.sentence))]);
      for (const detail of details) {
        if (detail && detail !== meaning) lines.push('  - ' + detail);
      }
    }
    return lines.length ? lines.join('\n') + '\n' : '';
  }

  // Match the native Anki Basic-note export. Keep the visible word order and
  // use the latest saved example on the back of each note.
  function ankiCell(value) {
    let body = '';
    const chars = [...String(value || '')];
    for (let i = 0; i < chars.length; i++) {
      const c = chars[i];
      if (c === '&') body += '&amp;';
      else if (c === '<') body += '&lt;';
      else if (c === '>') body += '&gt;';
      else if (c === '"') body += '&quot;';
      else if (c === '[') body += '&#91;';
      else if (c === '#' && !body) body += '&#35;';
      else if (c === '\r' && chars[i + 1] === '\n') continue;
      else if (c === '\n') body += '<br>';
      else if (/\p{Cc}/u.test(c)) body += ' ';
      else body += c;
    }
    if (/^[=+\-@]/.test(body.trimStart())) body = "'" + body;
    return body;
  }

  function ankiTags(tags) {
    const text = Array.isArray(tags) ? tags.map(tag => String(tag || '').trim().split(/\s+/).filter(Boolean).join('_'))
      .filter(Boolean).join(' ') : '';
    let field = text.replace(/[\p{Cc}<>"]/gu, '_');
    if (/^[=+\-@]/.test(field)) field = "'" + field;
    return field;
  }

  function masteredAnkiTsv(entries) {
    if (!Array.isArray(entries) || !entries.length) return '';
    const header = '#separator:tab\n#html:true\n#tags column:3\n#columns:Front\tBack\tTags\n';
    const rows = [];
    for (const entry of entries) {
      if (!entry || typeof entry.word !== 'string' || !entry.word.trim()) return '';
      const meaning = masteredMeaning(entry);
      const example = (Array.isArray(entry.sightings) ? [...entry.sightings].reverse() : [])
        .map(sighting => sighting?.sentence?.trim() || '').find(Boolean) || '';
      const back = [meaning, example].filter(Boolean).join('\n');
      rows.push([ankiCell(entry.word), ankiCell(back), ankiTags(entry.tags)].join('\t'));
    }
    return header + rows.join('\n') + '\n';
  }

  // JSON, CSV, TSV and Markdown tables share an allowlist. Never include review progress,
  // examples, apps or tags in these exports.
  const MASTERED_COLUMNS = ['word', 'masteredAtUtc', 'meaning', 'note'];

  function masteredExportRows(entries) {
    if (!Array.isArray(entries)) return [];
    const rows = [];
    for (const entry of entries) {
      if (!entry || typeof entry.word !== 'string' || !entry.word.trim()) return [];
      const masteredAt = masteredTimestamp(entry);
      const date = masteredAt === null ? null : new Date(masteredAt * 1000);
      const row = {
        word: entry.word,
        masteredAtUtc: date && Number.isFinite(date.getTime()) ? date.toISOString() : null,
      };
      const meaning = masteredMeaning(entry);
      const note = masteredText(entry.note);
      if (meaning) row.meaning = meaning;
      if (note) row.note = note;
      rows.push(row);
    }
    return rows;
  }

  function masteredJson(entries, { compact = false } = {}) {
    const rows = masteredExportRows(entries);
    if (!rows.length) return '';
    if (!compact) return JSON.stringify(rows, null, 2) + '\n';
    // JSON.stringify leaves these Unicode line breaks literal. Keep a single line on paste.
    return JSON.stringify(rows).replace(/[\u0085\u2028\u2029]/g,
      c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  }

  function masteredMarkdownTable(entries) {
    const rows = masteredExportRows(entries);
    if (!rows.length) return '';
    // Keep the generated ISO timestamp literal, including its hyphens and colons.
    const cells = rows.map(row => MASTERED_COLUMNS.map(key =>
      key === 'masteredAtUtc' ? row[key] : markdownText(row[key])));
    return markdownTable(MASTERED_COLUMNS, cells) + '\n';
  }

  function masteredSpreadsheetText(text) {
    // As in the native CSV export, preserve existing apostrophes and guard
    // formula-like cells. Also check after whitespace, as in Anki copy.
    return /^'*(?:[\t\r\n]|\s*[=+\-@])/.test(text) ? "'" + text : text;
  }

  function masteredDelimited(entries, separator, newline, formatCell, { includeHeader = true } = {}) {
    const rows = masteredExportRows(entries);
    if (!rows.length) return '';
    const lines = includeHeader ? [MASTERED_COLUMNS.join(separator)] : [];
    for (const row of rows) {
      lines.push(MASTERED_COLUMNS.map(key => formatCell(row[key] ?? '')).join(separator));
    }
    return lines.join(newline) + newline;
  }

  function masteredCsv(entries, options) {
    return masteredDelimited(entries, ',', '\r\n',
      text => '"' + masteredSpreadsheetText(text).replace(/"/g, '""') + '"', options);
  }

  // Escape backslashes too, so literal "\t" stays distinct from an actual tab.
  const TSV_ESCAPES = { '\\': '\\\\', '\t': '\\t', '\r': '\\r', '\n': '\\n' };
  function masteredTsv(entries) {
    return masteredDelimited(entries, '\t', '\n',
      text => masteredSpreadsheetText(text.replace(/[\\\t\r\n]/g, c => TSV_ESCAPES[c])));
  }

  function lexiconMarkdown(groups, options) {
    const blocks = [];
    for (const group of groups || []) {
      const title = markdownText(group.title);
      const body = masteredMarkdown(group.entries || [], options).trimEnd();
      if (title && body) blocks.push('## ' + title + '\n\n' + body);
      else if (body) blocks.push(body);
    }
    return blocks.length ? blocks.join('\n\n') + '\n' : '';
  }

  function localDayKey(ms) {
    return todayStr(new Date(ms));
  }

  // Entry.due is in Unix seconds. A local day may be shorter or longer than 24 hours.
  function tomorrowPreview(entries, nowMs = Date.now()) {
    const now = new Date(nowMs);
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);
    const from = start.getTime() / 1000, until = end.getTime() / 1000;
    const rows = [];
    for (const e of entries) {
      if (!e?.word || e.archived || e.stage >= SRS_INTERVALS.length ||
          !Number.isSafeInteger(e.due) || e.due < from || e.due >= until) continue;
      rows.push({
        word: e.word, meaning: e.gloss?.trim() || e.definition?.trim() || '',
        due: e.due, time: new Date(e.due * 1000).toTimeString().slice(0, 8),
      });
    }
    // Compare instants, including when the clock repeats an hour.
    rows.sort((a, b) => a.due - b.due || a.word.localeCompare(b.word));
    return { date: todayStr(start), rows };
  }

  function tomorrowMarkdown(rows) {
    return rows.map(({ time, word, meaning }) =>
      '- [ ] ' + time + ' **' + markdownText(word) + '**' +
      (meaning ? ' — ' + markdownText(meaning) : '') + '\n').join('');
  }

  // Construct both local midnights independently, even where DST skips midnight.
  function localWeekWindow(nowMs = Date.now(), weeksAgo = 0) {
    const now = new Date(nowMs);
    const midnight = offset => new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7 * weeksAgo + offset);
    const start = midnight(-6), today = midnight(0), end = midnight(1);
    return {
      startMs: start.getTime(), endMs: end.getTime(), todayMs: today.getTime(),
      start: todayStr(start), end: todayStr(today),
    };
  }

  // Compare calendar dates, not elapsed hours. The selected date may lie in
  // the middle of an earlier reporting week.
  function reportingWeek(nowMs, selectedMs) {
    function day(ms) {
      const d = new Date(ms);
      return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
    }
    return Math.max(0, Math.floor((day(nowMs) - day(selectedMs)) / (7 * 86400000)));
  }

  function oldestReportingWeek(entries, snapshot, nowMs) {
    let earliest = nowMs;
    function include(t) {
      if (Number.isFinite(t) && t > 0) earliest = Math.min(earliest, t * 1000);
    }
    for (const e of entries) {
      include(e?.added);
      include(e?.mastered_at);
    }
    for (const rows of [snapshot.review_events, snapshot.dictation_rounds]) {
      if (Array.isArray(rows)) for (const row of rows) include(row?.ts);
    }
    return reportingWeek(nowMs, earliest);
  }

  function weeklyReport(entries, events, nowMs = Date.now(), weeksAgo = 0) {
    const list = Array.isArray(entries) ? entries : [];
    const window = localWeekWindow(nowMs, weeksAgo);
    const inWindow = value => Number.isFinite(value) && value * 1000 >= window.startMs && value * 1000 < window.endMs;
    const newWords = list.filter(e => inWindow(Number(e?.added)));
    const masteredWords = list.filter(e => inWindow(Number(e?.mastered_at)) && !e.archived &&
      (e.stage == null || e.stage >= SRS_INTERVALS.length))
      .sort((a, b) => Number(a.mastered_at) - Number(b.mastered_at) || (a.word || '').localeCompare(b.word || ''));
    const available = Array.isArray(events) && events.every(e =>
      Number.isFinite(e?.ts) && e.ts >= 0 && e.ts <= 253402300799 && typeof e.correct === 'boolean');
    const ratings = available ? events.filter(e => inWindow(Number(e?.ts))) : [];
    const correct = ratings.reduce((sum, event) => sum + (event.correct === true ? 1 : 0), 0);
    const unknown = ratings.filter(event => typeof event.new_word !== 'boolean').length;
    const learned = ratings.filter(event => event.new_word === true).length;
    const dayKeys = new Set((available ? events : []).map(e => localDayKey(e.ts * 1000)));
    const cursor = new Date(window.todayMs);
    if (!dayKeys.has(todayStr(cursor))) cursor.setDate(cursor.getDate() - 1);
    let currentStreak = 0;
    while (dayKeys.has(todayStr(cursor))) {
      currentStreak++;
      cursor.setDate(cursor.getDate() - 1);
    }
    return {
      start: window.start,
      end: window.end,
      newWords: newWords.length,
      learned: available && !unknown ? learned : null,
      unknown,
      reviews: ratings.length,
      correct,
      correctRate: ratings.length ? correct / ratings.length : null,
      masteredCount: masteredWords.length,
      masteredWords,
      currentStreak,
      dataAvailable: available,
    };
  }

  function weeklyDictation(rounds, window) {
    if (rounds == null) return null;
    if (!Array.isArray(rounds) || rounds.length > 50) return { error: true };
    const words = new Map();
    let sessions = 0, good = 0, wrong = 0, skipped = 0, earliest = Infinity;
    for (const round of rounds) {
      if (!Number.isSafeInteger(round?.ts) || round.ts <= 0 || round.ts > 253402300799) return { error: true };
      const ms = round.ts * 1000;
      earliest = Math.min(earliest, ms);
      if (ms < window.startMs || ms >= window.endMs) continue;
      if (!Array.isArray(round.answers) || !round.answers.length || round.answers.length > 30) return { error: true };
      sessions++;
      for (const a of round.answers) {
        if (typeof a?.word !== 'string' || !a.word.trim()) return { error: true };
        const word = a.word.trim().replace(/\s+/g, ' ').toLowerCase();
        const row = words.get(word) || { word, good: 0, wrong: 0, skipped: 0 };
        if (a.outcome === 'good') { good++; row.good++; }
        else if (a.outcome === 'again') { wrong++; row.wrong++; }
        else if (a.outcome === 'skip') { skipped++; row.skipped++; }
        else return { error: true };
        words.set(word, row);
      }
    }
    const weak = [...words.values()].filter(w => w.wrong || w.skipped)
      .sort((a, b) => b.wrong - a.wrong || b.skipped - a.skipped || a.word.localeCompare(b.word));
    return { sessions, good, wrong, skipped, weak: weak.slice(0, 5),
      limited: rounds.length === 50 && window.startMs <= earliest };
  }

  function weeklyGoals(report, spelling, dailyGoal) {
    const cap = Number.isInteger(dailyGoal) ? clamp(dailyGoal, 5, 100) : 15;
    const low = report.correctRate != null && report.correctRate < 0.8;
    const start = !report.reviews || !report.dataAvailable;
    const daily = start ? 5 : clamp(Math.ceil(report.reviews * (low ? 8 : 11) / 70), 5, cap);
    const focus = spelling?.weak?.slice(0, 3).map(row => row.word) || [];
    return { daily, total: 7 * daily, cap, start, low, focus };
  }

  function weeklyReportMarkdown(report, labels) {
    const safe = value => markdownText(String(value ?? ''));
    const lines = [
      '# ' + safe(labels.title),
      safe(labels.period) + ': ' + safe(report.start) + ' → ' + safe(report.end),
      '',
      '- ' + safe(labels.newWords) + ': ' + safe(report.newWords),
      ...(labels.learned ? ['- ' + safe(labels.learned) + ': ' + safe(report.learned ?? labels.noRate)] : []),
      '- ' + safe(labels.reviews) + ': ' + safe(report.reviews),
      '- ' + safe(labels.correctRate) + ': ' + safe(report.correctRate == null ? labels.noRate : Math.round(report.correctRate * 100) + '%'),
      '- ' + safe(labels.masteredCount) + ': ' + safe(report.masteredCount),
      '- ' + safe(labels.streak) + ': ' + safe(report.currentStreak),
      '',
      '## ' + safe(labels.masteredTitle),
    ];
    if (report.masteredWords.length) {
      for (const entry of report.masteredWords) {
        const gloss = safe(entry.gloss) || safe(entry.definition);
        lines.push('- **' + safe(entry.word) + '**' + (gloss ? ' — ' + gloss : ''));
      }
    } else {
      lines.push('- ' + safe(labels.masteredEmpty));
    }
    for (const section of labels.sections || []) {
      lines.push('', '## ' + safe(section.title));
      for (const line of section.lines) lines.push('- ' + safe(line));
    }
    if (labels.note) lines.push('', safe(labels.note));
    return lines.join('\n') + '\n';
  }

  // ---------- 历史 v2：搜索 / 固定 / 模式筛选（v0.7.3） ----------
  const HISTORY_FILTERS = ['all', 'pinned', 'dict', 'translate'];
  const isHistoryFilter = (f) => HISTORY_FILTERS.includes(f);

  function historyText(value) {
    return typeof value === 'string' ? value : String(value || '');
  }

  // ASCII without capitals, CJK punctuation, kana and common Han characters
  // already have their lowercase form. Let JS handle every other script.
  const needsLower = /[^\x00-\x40\x5b-\x7f\u3000-\u30ff\u3400-\u9fff\uff01-\uff20]/;
  function lower(value, check) {
    const text = historyText(value);
    // A missing character rules out this query only. Leave the cache slot
    // unset for future edits. Look anywhere: lowercase can expand İ to i + dot.
    if (text.length >= 256 && check && check.raw && !text.includes(check.raw) &&
        (!check.upper || !text.includes(check.upper))) return undefined;
    // Native lowercase is fast on ASCII. Only try the extra scan when
    // either end looks non-ASCII, and always verify the *whole* field.
    if ((text.charCodeAt(0) >= 128 || text.charCodeAt(text.length - 1) >= 128) &&
        !needsLower.test(text)) return text;
    return text.toLowerCase();
  }

  // Search raw fields only when lowercasing can neither create nor change
  // any character in the query. Even lowercase 'k' can come from 'K'.
  const literalHistoryQuery = /^[\x20-\x40\x5b-\x60\x7b-\x7e\u3000-\u30ff\u3400-\u9fff\uff01-\uff20]+$/;
  const numberedHistoryEnd = /[0-9]{2}$/;

  function historyProbe(q, first) {
    // Both digits survive folding. Use the pair on raw fields and the
    // final digit to bound the full search in a cached lowercase field.
    if (first <= 0xff && numberedHistoryEnd.test(q)) {
      const offset = q.length - 1;
      return { probe: q[offset], offset, raw: q.slice(-2), upper: '' };
    }
    // Prefer numbered or punctuated endings. For English, try a letter
    // outside the most common English letters and skip k (also from K).
    let offset = -1;
    if (q.length > 1 && first <= 0xff) {
      // A shared prefix may end in whitespace, a poor discriminator.
      offset = /[^a-z\s]$/.test(q) ? q.length - 1 : q.search(/[bcfgjmpqvwxyz]/);
    }
    const probe = offset < 0 ? '' : q[offset];

    // On uncached fields, only reject on characters whose raw forms we
    // know. Exclude i and k (also produced by İ and K). A literal pair
    // narrows numbered searches more than a single digit.
    let raw = '', upper = '';
    if (first <= 0xff) {
      const ch = probe || q[0];
      if (/[a-hjl-z]/.test(ch)) {
        raw = ch;
        upper = ch.toUpperCase();
      } else if (literalHistoryQuery.test(ch)) {
        const tail = q.slice(-2);
        raw = literalHistoryQuery.test(tail) ? tail : ch;
      }
    }
    return { probe, offset, raw, upper };
  }

  function containsHistoryText(text, q, check) {
    if (text === undefined || text.length < q.length) return false;
    // At offset zero, includes already searches for the same first letter.
    if (!check || check.offset <= 0) return text.includes(q);
    // A full match cannot start before the first possible probe minus
    // its offset. Search the rest for the whole query, including overlaps.
    const at = text.indexOf(check.probe, check.offset);
    return at !== -1 && text.includes(q, at - check.offset);
  }

  // The unsigned range check also excludes code units below ASCII zero.
  function historyDigitMask(text) {
    let mask = 0;
    for (let j = 0; j < text.length; j++) {
      const n = (text.charCodeAt(j) - 48) >>> 0;
      if (n < 10) mask |= 1 << n;
    }
    return mask;
  }

  // Exact repeats need a fresh array, but its size is already known.
  function historyRowsAt(entries, positions) {
    const rows = new Array(positions.length);
    for (let i = 0; i < positions.length; i++) rows[i] = entries[positions[i]];
    return rows;
  }

  // Cache each field separately by position in this immutable snapshot.
  // Joining fields would let a query match across their boundaries.
  function createHistorySearch(entries) {
    let source, result, app, missingDigits;
    const candidateLimit = Math.floor(entries.length / 8);
    // Keep a short edit history, never a caller's mutable result array.
    const recent = [];
    return ({ query, filter } = {}) => {
      const q = String(query || '').trim().toLowerCase();
      const f = isHistoryFilter(filter) ? filter : 'all';
      if (!q && f === 'all') return entries.slice();
      // Adding a letter can change a Greek final sigma. Test containment
      // after folding. Only search a subset if it covers the new filter.
      let from = null;
      for (const hit of recent) {
        if (hit.filter === f && hit.query === q) {
          const positions = hit.matches;
          if (!positions.length) return [];
          if (positions.length === 1) return [entries[positions[0]]];
          return historyRowsAt(entries, positions);
        }
        if ((hit.filter === 'all' || hit.filter === f) && q.includes(hit.query) &&
            (!from || hit.matches.length < from.length)) from = hit.matches;
      }
      const next = { query: q, filter: f, matches: null, candidates: undefined, parent: undefined };
      const rows = [];
      const partial = !from && recent.length && q.length >= 4 && prefixCandidates(next);
      if (partial) {
        // A late overflow rules out the other rows already scanned. Only
        // check the recorded positions and the untouched tail, in that order.
        next.matches = scan(q, f, partial, rows);
        const start = partial[partial.length - 1] + 1;
        if (start < entries.length) next.matches = next.matches.concat(scan(q, f, null, rows, start));
      } else {
        const subset = from || next.candidates || next.parent;
        // Leave first searches, filtered scans and bounded edits on the
        // regular path. Only unrelated number changes need another full pass.
        next.matches = !subset && f === 'all' && recent.length &&
          q.charCodeAt(0) <= 0xff && numberedHistoryEnd.test(q)
          ? scanNumbered(q, prepare(q), rows)
          : scan(q, f, subset, rows);
      }
      if (recent.length === 4) recent.pop();
      recent.unshift(next);
      return rows;
    };

    // Replacing the last code unit can introduce rows absent from the
    // previous result. Scan the shared, already folded prefix once instead.
    function prefixCandidates(next) {
      const { query: q, filter: f } = next;
      const prefix = q.slice(0, -1);
      let sibling;
      for (const hit of recent) {
        if (hit.filter !== f || hit.query.length !== q.length) continue;
        if (hit.query.startsWith(prefix)) {
          // undefined = untried, null = too broad, [] = definitely empty.
          next.parent = hit.parent;
          next.candidates = hit.candidates;
          if (next.candidates !== undefined) return;
          // On 00 → 01, try the wider prefix first if even ten groups
          // the size of the previous result would fit. A complete parent
          // covers both this edit and the first change of tens digit.
          if (next.parent === undefined && q.length >= 5 &&
              hit.matches.length * 10 <= candidateLimit &&
              numberedHistoryEnd.test(q) && numberedHistoryEnd.test(hit.query)) {
            const partial = collect(next, 'parent', q.slice(0, -2));
            if (partial) return partial;
          }
          return collect(next, 'candidates', prefix);
        }
        // Estimate ten possible digits before trying a wider prefix.
        if (sibling || q.length < 5) continue;
        if (hit.parent === undefined &&
            (!hit.candidates || hit.candidates.length * 10 > candidateLimit)) continue;
        if (hit.query.startsWith(q.slice(0, -2))) sibling = hit;
      }
      // For word-509 → word-511, only a scan of "word-5" can cover
      // the new tens digit. The positions for "word-50" would miss it.
      if (!sibling || !numberedHistoryEnd.test(q) || !numberedHistoryEnd.test(sibling.query)) return;
      next.parent = sibling.parent;
      if (next.parent === undefined) return collect(next, 'parent', q.slice(0, -2));
      // A rejected parent says nothing about the new tens group. Collect
      // that group now so the following edit need not scan the snapshot.
      if (next.parent === null && sibling.candidates !== null) return collect(next, 'candidates', prefix);
    }

    function collect(next, key, prefix) {
      const positions = scan(prefix, next.filter, next.parent);
      if (positions.length + (next.parent ? next.parent.length : 0) <= candidateLimit) {
        next[key] = positions;
        return;
      }
      next[key] = null;
      // When narrowing a parent, fall back to its bounded list. Only
      // resume by snapshot position after scanning the snapshot itself.
      if (!next.parent && positions[positions.length - 1] >= entries.length / 2) return positions;
    }

    function prepare(q) {
      const first = q.charCodeAt(0);
      if (first > 0xff && literalHistoryQuery.test(q)) return null;
      if (q && !source) {
        source = new Array(entries.length);
        result = new Array(entries.length);
        app = new Array(entries.length);
      }
      return historyProbe(q, first);
    }

    function scanNumbered(q, check, rows) {
      // Keep the first jump cheap. On later jumps, use one spare bit
      // to mark rows for which all ten digits have been checked.
      const learnAll = missingDigits !== undefined;
      const complete = 1 << 10;
      const allDigits = complete - 1;
      missingDigits ??= new Uint16Array(entries.length);
      const digit = check.probe;
      const bit = 1 << (digit.charCodeAt(0) - 48);
      let required = 0;
      for (let j = q.length - 1; j >= 0; j--) {
        const n = q.charCodeAt(j) - 48;
        if (n < 0 || n > 9) break;
        required |= 1 << n;
      }
      const matches = [];
      const count = entries.length;
      for (let i = 0; i < count; i++) {
        if (missingDigits[i] & required) continue;
        const h = entries[i];
        if (!(missingDigits[i] & complete)) {
          const original = source[i], translation = result[i], name = app[i];
          // Only walk short, already folded strings. Never fill a missing
          // cache slot or read a long field just to build a complete mask.
          if (learnAll && original !== undefined && translation !== undefined && name !== undefined &&
              original.length + translation.length + name.length <= 64) {
            const present = historyDigitMask(original) | historyDigitMask(translation) | historyDigitMask(name);
            missingDigits[i] = complete | (allDigits ^ present);
            if (missingDigits[i] & required) continue;
          } else if (!(original ?? historyText(h.source)).includes(digit) &&
                     !(translation ?? historyText(h.result)).includes(digit) &&
                     !(name ?? historyText(h.app)).includes(digit)) {
            missingDigits[i] |= bit;
            continue;
          }
        }
        // A mask can only rule a row out. Check each folded field separately.
        if (missingDigits[i] & complete) {
          if (!source[i].includes(q) && !result[i].includes(q) && !app[i].includes(q)) continue;
        } else if (!containsHistoryText(source[i] ??= lower(h.source, check), q, check) &&
            !containsHistoryText(result[i] ??= lower(h.result, check), q, check) &&
            !containsHistoryText(app[i] ??= lower(h.app), q)) continue;
        matches.push(i);
        rows.push(h);
      }
      return matches;
    }

    function scan(q, f, from, rows, start = 0) {
      const matches = [];
      const check = prepare(q);
      const count = from ? from.length : entries.length;
      const limit = candidateLimit - (from ? from.length : 0);
      for (let j = start; j < count; j++) {
        const i = from ? from[j] : j;
        const h = entries[i];
        if (f !== 'all') {
          if (f === 'pinned' && !h.pinned) continue;
          if (f === 'dict' && h.mode !== 'dict') continue;
          if (f === 'translate' && h.mode === 'dict') continue; // Includes subtitles.
        }
        if (!check) {
          if (!historyText(h.source).includes(q) &&
              !historyText(h.result).includes(q) &&
              !historyText(h.app).includes(q)) continue;
        } else if (q) {
          if (!containsHistoryText(source[i] ??= lower(h.source, check), q, check) &&
              !containsHistoryText(result[i] ??= lower(h.result, check), q, check) &&
              !containsHistoryText(app[i] ??= lower(h.app), q)) continue;
        }
        matches.push(i);
        if (rows) rows.push(h);
        // Keep the first excess position so collect can detect overflow.
        else if (matches.length > limit) break;
      }
      return matches;
    }
  }

  // One-shot callers may mutate their records between calls.
  function filterHistory(entries, options) {
    return createHistorySearch(entries || [])(options);
  }

  // 朗读发音的语言猜测：按文字体系给 speechSynthesis 选语言。
  // 日文的假名、韩文的谚文先于汉字判断（日文里也含汉字）。
  const JA_OR_KO_RE = /[\u3040-\u30ff\uac00-\ud7af]/g;
  const JA_RE = /[\u3040-\u30ff]/;
  const ZH_RE = /[一-鿿]/;
  function guessSpeechLang(text) {
    const t = String(text || '');
    // 一次跳过不含假名或谚文的前缀。先碰到谚文时，后面的假名仍然优先。
    JA_OR_KO_RE.lastIndex = 0;
    if (!JA_OR_KO_RE.test(t)) return ZH_RE.test(t) ? 'zh-CN' : 'en-US';
    const end = JA_OR_KO_RE.lastIndex;
    if (t.charCodeAt(end - 1) < 0xac00) return 'ja-JP';
    return JA_RE.test(t.slice(end)) ? 'ja-JP' : 'ko-KR';
  }

  // ---------- 回响 v2：SM-2 预览与出题模式（与后端 lexicon.rs 口径一致） ----------
  const SRS_EASE = { min: 1.3, max: 3.0, def: 2.5 };
  // 旧版 stage 是这张表的下标（stage 3 = 正在等 7 天）；interval_days 缺失时按它播种
  const SRS_INTERVALS = [1, 2, 4, 7, 15, 30, 60, 120];
  const SRS_CAP = 365;

  // 词条当前间隔（天）：与后端 effective_interval 一致——interval_days>0 用之，
  // 否则 stage>0 按旧间隔表播种，否则 0（新词）
  function entryIntervalDays(e) {
    const iv = Number(e?.interval_days) || 0;
    if (iv > 0) return iv;
    const s = Math.min(Math.max(0, Number(e?.stage) || 0), SRS_INTERVALS.length - 1);
    return s > 0 ? SRS_INTERVALS[s] : 0;
  }

  // 词条当前难度系数：缺失/非法值回退 2.5，收敛 1.3..=3.0（与后端 effective_ease 一致）
  function entryEase(e) {
    const n = Number(e?.ease);
    return clamp(Number.isFinite(n) && n > 0 ? n : SRS_EASE.def, SRS_EASE.min, SRS_EASE.max);
  }

  // 四档评分的下次间隔预览（天）：与后端 next_schedule/preview_intervals 一致
  function previewIntervals(e) {
    const ease = entryEase(e);
    const prev = entryIntervalDays(e);
    const reviews = Number(e?.reviews) || 0;
    const good = reviews === 0 ? 1 : reviews === 1 ? 3 : Math.min(Math.max(prev * ease, prev + 1), SRS_CAP);
    const easy = reviews === 0 ? 4 : Math.min(Math.max(prev * ease * 1.3, prev + 2), SRS_CAP);
    return {
      again: 1,
      hard: Math.max(Math.max(prev, 1) * 1.2, 1),
      good,
      easy,
    };
  }

  // 评分按钮的间隔下标：<=0 当天，>=365 封顶，其余四舍五入取整天
  function formatIntervalDays(d) {
    const n = Number(d);
    if (!Number.isFinite(n) || n <= 0) return msg('today');
    const count = clamp(Math.round(n), 1, SRS_CAP);
    return count === 1 ? msg('day') : msg('days', { count });
  }

  // 出题模式：cloze 原句挖空 / recall 看释义想词
  const ECHO_MODES = ['cloze', 'recall'];
  const ECHO_MODE_LABELS = {
    get cloze() { return msg('cloze'); },
    get recall() { return msg('recall'); },
  };
  const isEchoMode = (m) => ECHO_MODES.includes(m);
  const echoModeLabel = (m) => ECHO_MODE_LABELS[isEchoMode(m) ? m : 'cloze'];
  const nextEchoMode = (m) => (m === 'recall' ? 'cloze' : 'recall');

  // 四档评分的 ID 和快捷键不随界面语言变化。
  const ECHO_GRADES = ['again', 'hard', 'good', 'easy'].map((id, i) => ({
    id, key: String(i + 1), get label() { return msg(id); },
  }));

  // ---------- 设置校验 ----------
  function isValidEndpoint(url) {
    const u = String(url || '').trim();
    if (!u) return false;
    try {
      const p = new URL(u);
      return (p.protocol === 'http:' || p.protocol === 'https:') && !!p.hostname;
    } catch {
      return false;
    }
  }

  // 接口地址严格校验（与后端 validate_endpoint_url 口径一致）：
  // 空串/控制字符/空白/内嵌凭证/非 HTTP(S) 拒绝；https 放行；
  // 非本机 http 仅在显式勾选 allowInsecureHttp 时放行。返回错误文案或 null。
  function endpointUrlError(url, allowInsecureHttp) {
    const u = String(url || '').trim();
    if (!u) return msg('missingUrl');
    if (/[\x00-\x1F\x7F]/.test(String(url))) return msg('urlControl');
    if (/\s/.test(u)) return msg('urlSpace');
    let p;
    try {
      p = new URL(u);
    } catch {
      return msg('invalidUrl');
    }
    if (p.protocol !== 'http:' && p.protocol !== 'https:') return msg('protocol');
    if (!p.hostname) return msg('host');
    if (p.username || p.password) return msg('urlUser');
    if (p.protocol === 'http:' && !allowInsecureHttp && !isLocalEndpoint(u)) {
      return msg('remoteHttp');
    }
    return null;
  }

  const isValidModel = (m) => { const v = String(m || '').trim(); return !!v && !/\s/.test(v); };

  // Glance targets macOS. Keep Control distinct from Command, including in pasted accelerators.
  // Same bits as hotkeys.rs. Build the 16 canonical prefixes once, in display order.
  const COMMAND = 1, CONTROL = 2, ALT = 4, SHIFT = 8;
  const MOD_NAMES = new Map([[COMMAND, 'CommandOrControl'], [CONTROL, 'Control'], [ALT, 'Alt'], [SHIFT, 'Shift']]);
  const MOD_PREFIX = Array.from({ length: 16 }, (_, mask) => {
    let prefix = '';
    for (const [bit, name] of MOD_NAMES) if (mask & bit) prefix += name + '+';
    return prefix;
  });
  const MOD_ALIAS = new Map([
    ...['commandorcontrol', 'cmdorctrl', 'cmdorcontrol', 'commandorctrl', 'cmd', 'command', 'meta', 'super'].map(m => [m, COMMAND]),
    ['ctrl', CONTROL], ['control', CONTROL], ['option', ALT], ['alt', ALT], ['shift', SHIFT],
  ]);
  const KEY_ALIAS = new Map([
    ['esc', 'Escape'], ['return', 'Enter'], ['up', 'ArrowUp'], ['down', 'ArrowDown'],
    ['left', 'ArrowLeft'], ['right', 'ArrowRight'], ['del', 'Delete'],
    [',', 'Comma'], ['.', 'Period'], ['/', 'Slash'], ['-', 'Minus'], ['=', 'Equal'],
    [';', 'Semicolon'], ["'", 'Quote'], ['`', 'Backquote'], ['[', 'BracketLeft'],
    [']', 'BracketRight'], ['\\', 'Backslash'],
  ]);
  for (const code of [
    ...KEY_ALIAS.values(), 'Space', 'Tab', 'Backspace', 'Home', 'End', 'Insert', 'PageUp', 'PageDown',
    'CapsLock', 'NumLock', 'ScrollLock', 'PrintScreen', 'Pause', 'IntlBackslash',
    'NumpadAdd', 'NumpadSubtract', 'NumpadMultiply', 'NumpadDivide', 'NumpadDecimal', 'NumpadEnter',
    'NumpadEqual', 'NumpadComma', 'AudioVolumeMute', 'AudioVolumeDown', 'AudioVolumeUp',
    'MediaPlayPause', 'MediaStop', 'MediaTrackNext', 'MediaTrackPrevious',
  ]) KEY_ALIAS.set(code.toLowerCase(), code);

  for (const letter of 'abcdefghijklmnopqrstuvwxyz') {
    KEY_ALIAS.set(letter, letter.toUpperCase());
    KEY_ALIAS.set('key' + letter, letter.toUpperCase());
  }
  for (let i = 0; i <= 9; i++) {
    KEY_ALIAS.set(String(i), String(i));
    KEY_ALIAS.set('digit' + i, String(i));
    KEY_ALIAS.set('numpad' + i, 'Numpad' + i);
  }
  for (let i = 1; i <= 24; i++) KEY_ALIAS.set('f' + i, 'F' + i);
  const hotkeyCode = raw => KEY_ALIAS.get(raw.toLowerCase());

  function composeHotkey(mask, key) {
    if (!key) return '';
    // Avoid taking over normal typing globally. Allow standalone function/media keys.
    if (!(mask & (COMMAND | CONTROL | ALT)) && !/^(F\d|Media|Audio)/.test(key)) return '';
    return MOD_PREFIX[mask] + key;
  }

  function normalizeHotkey(hk) {
    const text = String(hk ?? '');
    let start = 0, mask = 0;
    for (let end; (end = text.indexOf('+', start)) !== -1; start = end + 1) {
      const bit = MOD_ALIAS.get(text.slice(start, end).trim().toLowerCase());
      if (!bit || (mask & bit)) return '';
      mask |= bit;
    }
    return composeHotkey(mask, hotkeyCode(text.slice(start).trim()));
  }
  const isValidHotkey = hk => !!normalizeHotkey(hk);

  const RESERVED_KEYS = new Set(['CommandOrControl+Q']);
  for (const code of ['1', '2', '3', '4', 'R', 'P', 'B', 'E', 'S', 'C', 'F', 'Comma', 'Enter']) {
    RESERVED_KEYS.add(MOD_PREFIX[COMMAND] + code);
    RESERVED_KEYS.add(MOD_PREFIX[CONTROL] + code);
  }
  const HOTKEY_LABELS = ['capture', 'clipShortcut', 'lens'];
  // Only the three fixed action names are interpolated. Never cache a user's draft.
  let conflictLocale = null, conflicts;
  function conflict(other) {
    if (conflictLocale !== i18n.locale) {
      conflicts = HOTKEY_LABELS.map(label => msg('hotkeyConflict', { action: msg(label) }));
      conflictLocale = i18n.locale;
    }
    return conflicts[other];
  }

  // Reuse only canonical strings that this parser produced, one per slot.
  // Aliases and invalid input are parsed again. Always recheck cross-slot conflicts.
  const lastKeys = ['', '', ''];
  function inspectHotkeys(hotkeys) {
    const keys = [], issues = [];
    hotkeys.forEach((raw, i) => {
      const shortcut = String(raw ?? '').trim();
      let key = lastKeys[i];
      if (shortcut !== key) {
        key = shortcut && normalizeHotkey(shortcut);
        if (i < lastKeys.length) lastKeys[i] = key;
      }
      // Only three slots. Search the already normalized keys before appending this one.
      const first = key ? keys.indexOf(key) : -1;
      keys[i] = key;
      if (first !== -1) {
        issues[first] = conflict(i);
        issues[i] = conflict(first);
      } else if (shortcut && !key) {
        issues[i] = msg('hotkeyInvalid');
      } else {
        issues[i] = RESERVED_KEYS.has(key) ? msg('hotkeyReserved') : '';
      }
    });
    return { keys, issues };
  }
  const hotkeyIssues = hotkeys => inspectHotkeys(hotkeys).issues;

  function recordedHotkey(event) {
    const { metaKey, ctrlKey, altKey, shiftKey } = event;
    const mask = (metaKey ? COMMAND : 0) | (ctrlKey ? CONTROL : 0) | (altKey ? ALT : 0) | (shiftKey ? SHIFT : 0);
    return composeHotkey(mask, hotkeyCode(event.code || event.key));
  }

  // 返回错误文案；通过则返回 null。快捷键留空合法（等于不注册）
  function validateSettings(f) {
    const ep = endpointUrlError(f.base_url, !!f.allow_insecure_http);
    if (ep) return ep;
    if (!isValidModel(f.model)) return msg('modelError');
    const t = String(f.temperature ?? '').trim();
    if (t !== '') {
      const n = parseFloat(t);
      if (!Number.isFinite(n)) return msg('tempError');
      if (n < 0 || n > 2) return msg('tempError');
    }
    return hotkeyIssues(f.hotkeys || []).find(Boolean) || null;
  }

  // ---------- 键盘优先：分层 Esc 与快捷键路由 ----------
  // 分层 Esc 的动作枚举：关弹层 → 回整句 → 回主视图 → 隐藏窗口，一层只退一步
  const ESC_ACTIONS = ['close-overlay', 'back-to-sentence', 'back-to-main', 'hide-window'];

  // 决定这一次 Esc 做什么（纯函数，main.js 把 UI 状态传进来）：
  // state = { editorOpen, modalOpen, view, drilledDown }
  //  · 行内编辑器/弹层（含周报预览和词汇统计）→ close-overlay 先关最上层
  //  · 点词下钻中（可以返回整句）→ back-to-sentence
  //  · 二级视图（settings/lexicon/history/review）→ back-to-main
  //  · 主视图 → hide-window
  function resolveEscAction(state) {
    const s = state || {};
    if (s.editorOpen || s.modalOpen || s.view === 'report' || s.view === 'stats') return 'close-overlay';
    if (s.drilledDown) return 'back-to-sentence';
    if (s.view && s.view !== 'main') return 'back-to-main';
    return 'hide-window';
  }

  // 焦点落在输入控件里时快捷键全部让位（Esc 与 ⌘↩ 除外），
  // 不然在输入框里按 ⌘C/⌘B/⌘1 会抢走系统/编辑语义
  const EDITABLE_TAGS = ['INPUT', 'TEXTAREA', 'SELECT'];
  // Match common HTML tags directly. Only other spellings need a normalized lookup.
  const [INPUT, TEXTAREA, SELECT] = EDITABLE_TAGS;
  const isEditableTarget = (tagName) =>
    tagName === INPUT || tagName === TEXTAREA || tagName === SELECT ||
    EDITABLE_TAGS.includes(String(tagName || '').toUpperCase());
  function shouldSuppressShortcut(tagName, key, meta) {
    if (!isEditableTarget(tagName)) return false;
    if (key === 'Escape') return false;
    if (meta && key === 'Enter') return false;
    return true;
  }

  // ⌘+数字 视图切换：⌘1 翻译结果 / ⌘2 遇见本 / ⌘3 回响复习 / ⌘4 历史记录
  const VIEW_SHORTCUTS = { '1': 'main', '2': 'lexicon', '3': 'review', '4': 'history' };
  const viewForShortcut = (key) => VIEW_SHORTCUTS[String(key || '').toLowerCase()] || null;

  // 把 "CommandOrControl+Shift+1" 渲染成 ['⌘','⇧','1'] 这样的按键序列，
  // 给空状态/新手引导里展示「当前真实配置的快捷键」用
  const HOTKEY_GLYPHS = {
    commandorcontrol: '⌘', cmdorctrl: '⌘', cmdorcontrol: '⌘', command: '⌘', cmd: '⌘', super: '⌘', meta: '⌘',
    control: '⌃', ctrl: '⌃', shift: '⇧', alt: '⌥', option: '⌥',
    enter: '↩', return: '↩', space: '␣', tab: '⇥', escape: '⎋', esc: '⎋',
    up: '↑', down: '↓', left: '←', right: '→', backspace: '⌫', delete: '⌦',
    capslock: '⇪', minus: '-', equal: '=', comma: ',', period: '.', slash: '/',
  };
  function hotkeyGlyphs(accel) {
    const s = String(accel || '').trim();
    if (!s) return [];
    return s.split('+').map((t) => {
      const k = t.trim();
      if (!k) return '';
      const code = MOD_NAMES.get(MOD_ALIAS.get(k.toLowerCase())) || hotkeyCode(k) || k;
      return HOTKEY_GLYPHS[code.toLowerCase().replace(/^arrow/, '')] || code;
    }).filter(Boolean);
  }

  // 屏幕录制权限状态 → 展示语义：引导卡与诊断面板共用一份口径。
  // 入参是后端 check_screen_permission 的结果（true/false）或 null（还没查）、unknown（查询失败）。
  function screenPermissionStatus(granted) {
    if (granted === true) return { label: msg('granted'), ok: true };
    if (granted === false) return { label: msg('denied'), ok: false };
    if (granted === 'unknown') return { label: msg('permissionUnknown'), ok: null };
    return { label: msg('checking'), ok: null };
  }

  const GlanceHelpers = {
    clamp, parseNumber, parseTemperature, escapeHtml, joinStatus,
    WORD_RE, wordTokens, lemmas, clozeForms, isKnownWord, sentenceAt, wordRangeIn, cloze,
    ago, todayStr,
    isValidEndpoint, isValidModel, isValidHotkey, normalizeHotkey, inspectHotkeys, hotkeyIssues, recordedHotkey, validateSettings, endpointUrlError,
    OCR_LANGUAGE_CODES, TARGET_LANGUAGE_CODES,
    isValidOcrLanguage, isValidTargetLang, normalizeOcrLanguages, normalizeTargetLang,
    PROFILE_PRESETS, TRANSLATION_STYLES, isValidTranslationStyle, normalizeTranslationStyle,
    isLocalEndpoint, needsApiKey, CUSTOM_PROMPT_MAX, sanitizeCustomPrompt, newProfileId,
    LENS_FONT_SIZE, LENS_INTERVAL, LENS_OPACITY, LENS_OPACITY_STEPS,
    normalizeLensFontSize, normalizeLensInterval, normalizeLensOpacity, nextLensOpacity,
    TAG_MAX_COUNT, TAG_MAX_LEN, parseTagsInput, normalizeTags, UNTAGGED, lexiconAllTags, tagMasteryRows,
    lexiconFilterEntries, lexiconDueMatches, lexiconSortEntries, groupLexiconByTag, lexiconMarkdown, markdownText, markdownTable,
    MASTERED_INITIALS, MASTERED_SORTS, masteredEntries, masteredSortEntries, masteredMeaning, searchMastered, masteredRangeMatches,
    groupMasteredByDay, masteredPlainText, masteredMarkdown, masteredMarkdownTable, masteredAnkiTsv, masteredJson, masteredCsv, masteredTsv,
    tomorrowPreview, tomorrowMarkdown,
    localDayKey, localWeekWindow, reportingWeek, oldestReportingWeek, weeklyReport, weeklyReportMarkdown,
    weeklyDictation, weeklyGoals,
    HISTORY_FILTERS, isHistoryFilter, filterHistory, createHistorySearch, guessSpeechLang,
    SRS_EASE, SRS_INTERVALS, SRS_CAP, entryIntervalDays, entryEase,
    previewIntervals, formatIntervalDays,
    ECHO_MODES, ECHO_MODE_LABELS, ECHO_GRADES, isEchoMode, echoModeLabel, nextEchoMode,
    ESC_ACTIONS, resolveEscAction, EDITABLE_TAGS, isEditableTarget, shouldSuppressShortcut,
    VIEW_SHORTCUTS, viewForShortcut, HOTKEY_GLYPHS, hotkeyGlyphs,
    screenPermissionStatus,
  };
  root.GlanceHelpers = GlanceHelpers;
  if (typeof module !== 'undefined' && module.exports) module.exports = GlanceHelpers;
})(typeof globalThis !== 'undefined' ? globalThis : this);
