const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const $ = (s) => document.querySelector(s);
const {
  WORD_RE, lemmas, sentenceAt, wordRangeIn, cloze: clozeOf,
  ago, todayStr, joinStatus, parseTemperature, escapeHtml, validateSettings,
  isValidOcrLanguage, normalizeOcrLanguages, normalizeTargetLang,
  PROFILE_PRESETS, isLocalEndpoint, sanitizeCustomPrompt, newProfileId,
  isValidTranslationStyle, normalizeTranslationStyle,
  TAG_MAX_LEN, TAG_MAX_COUNT, parseTagsInput, lexiconAllTags, lexiconFilterEntries, lexiconDueMatches, lexiconSortEntries,
  groupLexiconByTag, lexiconMarkdown, markdownText, markdownTable, normalizeTags, UNTAGGED, tagMasteryRows,
  MASTERED_INITIALS, MASTERED_SORTS, masteredEntries, masteredSortEntries, masteredMeaning, searchMastered, masteredRangeMatches,
  groupMasteredByDay, masteredPlainText, masteredMarkdown, masteredMarkdownTable, masteredAnkiTsv, masteredJson, masteredCsv, masteredTsv,
  tomorrowPreview, tomorrowMarkdown,
  weeklyReport: buildWeeklyReport, weeklyReportMarkdown, localWeekWindow,
  reportingWeek, oldestReportingWeek, weeklyDictation, weeklyGoals,
  formatIntervalDays, echoModeLabel, nextEchoMode, ECHO_GRADES,
  resolveEscAction, isEditableTarget, shouldSuppressShortcut, viewForShortcut,
  hotkeyGlyphs, inspectHotkeys, normalizeHotkey, recordedHotkey,
  createHistorySearch, guessSpeechLang, screenPermissionStatus,
} = window.GlanceHelpers;

const el = {
  empty: $('#empty'), result: $('#result'), skeleton: $('#skeleton'),
  loading: $('#setup-loading'), setup: $('#onb-settings'), setupError: $('#onb-config-error'),
  onbActions: $('#onb-perm-actions'), onbCapture: $('#onb-capture'),
  permBanner: $('#settings-perm-banner'),
  tr: $('#translation'), err: $('#error'), src: $('#source'), srcView: $('#source-view'), srcApp: $('#src-app'),
  sourceBox: $('#source-box'), errorActions: $('#error-actions'), permissionActions: $('#error-perm-actions'),
  retry: $('#btn-err-retry'), fixSettings: $('#btn-err-settings'), editSource: $('#btn-err-edit'), recapture: $('#btn-err-capture'),
  srcLanguage: $('#src-language'),
  chip: $('#chip'), status: $('#status'), copy: $('#btn-copy'), explain: $('#btn-explain'),
  mode: $('#btn-mode'), edit: $('#btn-edit'), retr: $('#btn-retranslate'), back: $('#btn-back'),
  speak: $('#btn-speak'), speakTranslation: $('#btn-speak-translation'),
  collect: $('#btn-collect'), profileQuick: $('#profile-quick'),
  hits: $('#hits'), collected: $('#collected'),
  main: $('#view-main'), settings: $('#view-settings'), lexicon: $('#view-lexicon'),
  causes: $('#view-causes'), review: $('#view-review'), wrong: $('#view-wrong'), report: $('#view-report'), stats: $('#view-stats'),
  sentence: $('#view-sentence'), guess: $('#view-guess'), leech: $('#view-leech'), parts: $('#view-parts'), race: $('#view-race'),
  stories: $('#view-stories'), families: $('#view-families'),
  grammar: $('#view-grammar'), clinic: $('#view-clinic'), collocation: $('#view-collocation'), listening: $('#view-listening'), pairs: $('#view-pairs'), shadow: $('#view-shadow'), role: $('#view-role'), checkIn: $('#view-check-in'),
  confusion: $('#view-confusion'), vocab: $('#view-vocab'), exam: $('#view-exam'), writing: $('#view-writing'), planner: $('#view-planner'), reader: $('#view-reader'), timed: $('#view-timed'), article: $('#view-article'), achievements: $('#view-achievements'),
  mastered: $('#view-mastered'), tomorrow: $('#view-tomorrow'),
  form: $('#settings-form'), msg: $('#settings-msg'),
  uiLang: $('#ui-lang'), profileSelect: $('#profile-select'), keyHint: $('#key-hint'),
  diagStats: $('#diag-stats'), diagError: $('#diag-error'), dictionaryStatus: $('#dictionary-status'),
  installedVersion: $('#installed-version'), releasesError: $('#releases-error'),
  lensButton: $('#btn-lens'), dueBadge: $('#due-badge'), dueBanner: $('#due-banner'), lexReview: $('#lex-review'),
  lexList: $('#lex-list'), lexStats: $('#lex-stats'), lexEmpty: $('#lex-empty'), lexSearch: $('#lex-search'),
  lexPages: $('#lex-pages'), lexPrev: $('#lex-prev'), lexNext: $('#lex-next'), lexRange: $('#lex-range'),
  lexBar: $('#lex-bar'), lexData: $('#lex-data'), lexTag: $('#lex-tag'), lexGroup: $('#lex-group'), lexSort: $('#lex-sort'), lexCopy: $('#lex-copy'),
  histBar: $('#hist-bar'), histClear: $('#hist-clear'), histExport: $('#hist-export'),
  restoreBar: $('#restore-bar'), restoreFile: $('#restore-file'),
  emptyDefault: $('#empty-default'), onboarding: $('#onboarding'), onbHotkey: $('#onb-hotkey'),
};

let current = 0;          // 当前请求编号
let editing = !el.src.hidden;
let activeRequest = null; // Only the displayed translation owns a retry, including its word context.
let restoredResult = false; // 返回整句或打开历史后，不接收已离开的请求的尾帧
let completedResult = null; // Trim once at completion, including any final buffered delta.
let mode = 'translate';   // translate | dict | explain
let ocrMs = 0, ocrLabel = '';
let model = '';
let profileName = '';     // 当前激活模型方案名（状态栏 tooltip）
let profiles = [];        // 设置页里编辑中的方案列表（api_key 只在本地内存）
let activeProfileId = 'default';
let pinned = null; // The native window can outlive a WebView reload.
let pending = '';         // 待渲染的增量，合并到一帧，减少重排
let frameQueued = false;
let waitingForText = false;
let known = new Set();    // 遇见本里的词
let sourceText = '';
let sourceHasText = false;
let sourceApp = '';
let sourceLanguage = null;
const ocrNames = new Map([
  ['en-US', 'english'], ['ja-JP', 'japanese'], ['ko-KR', 'korean'], ['zh-Hans', 'zhCN'],
  ['zh-Hant', 'zhTW'], ['fr-FR', 'french'], ['de-DE', 'german'], ['es-ES', 'spanish'],
]);
let backState = null;     // 点词查询前的整句结果，用于「返回整句」
let curView = 'main';     // 当前视图：main | settings | lexicon | wrong | mastered | tomorrow | review | report | stats
// A newer destination supersedes pending reads even before its own view is ready.
let navigationId = 0;
let needsSetup = null;    // 读到实际配置之前不显示「已配置」或默认快捷键
const defaultHotkeys = [1, 2, 3].map(n => 'CommandOrControl+Shift+' + n);
const speakHotkey = 'CommandOrControl+Shift+S';
let activeHotkeys = defaultHotkeys;
let registeredHotkeys = new Set();
let inactiveHotkeys = [];
let hotkeyNotice = '';
let hotkeyStatusPending = true;
let screenPerm = null;    // null=检查中，unknown=查询失败，布尔值=已确认的权限
let permissionRequest = 0, permissionRevision = 0;
let manualCheck = null;

const i18n = window.GlanceI18n;
const { msg, errorInfo, errorText } = i18n;
const reviewReceiptTools = window.GlanceReviewSummary;
const focusTools = window.GlanceReviewFocus;
const modeLabel = (id) => msg(id === 'subtitle' ? 'lens' : id === 'dict' || id === 'explain' ? id : 'translate');
// The busy and completed states share the same localized capture time.
function updateOcrLabel(ms = ocrMs) {
  ocrMs = ms;
  ocrLabel = ms ? msg('ocrTime', { time: ms + ' ms' }) : '';
}
const withOcr = label => ocrLabel ? ocrLabel + ' · ' + label : label;
// Keep the formatters stable for a displayed result across language changes.
const readLocalLabels = () => ({
  dictionary: msg('offlineDictionary'), history: msg('fromHistory'), memory: msg('cached'),
  // The mode chip and action alternate on every lookup and return.
  translate: null, dict: null, toSentence: null, toDictionary: null,
  translating: null, lookingUp: null, explaining: null,
  // Resolve each pin action on first use, never on an unpinned startup.
  pinTip: null, unpinTip: null,
});
let localLabels = readLocalLabels();
const dictionaryStatus = () => withOcr(localLabels.dictionary);
const historyStatus = () => withOcr(localLabels.history);
const cachedStatus = () => withOcr(localLabels.memory);
const timedStatus = ms => () => withOcr(modeLabel(mode) + ' ' + ms + ' ms');
const requestStatus = () => {
  if (mode === 'dict') return withOcr(localLabels.lookingUp ??= msg('lookingUp'));
  if (mode === 'explain') return withOcr(localLabels.explaining ??= msg('explaining'));
  return withOcr(localLabels.translating ??= msg('translating'));
};

// A language change can happen while the result is still on screen.
let statusLabel = null;
let statusNotice = '';
let statusTitle = el.status.title;
let serviceTitle = '';
let lastError = null; // An empty error is still a failure and blocks late replies.
let hiddenErrorText = false;
// Track the two initially hidden notices so a retry can skip both DOM reads.
let collectedCount; // undefined when hidden, null for a newly collected word
let lastHits = null;
const renderStatus = () => {
  el.status.textContent = statusNotice ? msg(statusNotice) : statusLabel?.() ?? '';
  const title = statusLabel === dictionaryStatus ? 'dictionary.tsv' : serviceTitle;
  // Only this renderer owns the tooltip. Don't read it back for every status change.
  if (statusTitle !== title) el.status.title = statusTitle = title;
};
const setStatus = (label = null) => {
  statusNotice = '';
  statusLabel = label;
  renderStatus();
};
function renderCollected() {
  el.collected.textContent = collectedCount == null
    ? msg('collected') : msg('encounter', { count: collectedCount });
}

// 安全 DOM 构造：替代 innerHTML，所有文本走 textContent，杜绝注入面
function elem(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

// ---------- 遇见本词形匹配（与后端一致，实现在 lib/helpers.js） ----------
let knownRevision = null, knownEdits = 0, focusRequest = 0, dueEvents = 0;
function knownChanged(change) {
  knownRevision = null;
  knownEdits++;
  refreshHighlights(change);
}

const fullHighlightRefresh = { added: null };
// Lexicon::words 返回不重复的键，顺序不固定。等长时必须全部命中，
// 多一个时必须恰好有一个新词，才能排除同时删除、替换了旧词的情况。
function snapshotChange(words) {
  const extra = words.length - known.size;
  if (extra !== 0 && extra !== 1) return fullHighlightRefresh;
  let change = null;
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (known.has(word)) continue;
    if (!extra || change) return fullHighlightRefresh;
    change = { added: word };
  }
  return change;
}

async function refreshWindow() {
  const request = ++focusRequest, edits = knownEdits, events = dueEvents;
  let snapshot;
  try {
    snapshot = await invoke('window_focus_snapshot', { revision: knownRevision });
  } catch {
    return; // Keep the last confirmed view and retry on the next focus.
  }
  if (request !== focusRequest) return;
  // An initial load may still be missing the rest of the book after a local edit.
  if (edits !== knownEdits) return refreshWindow();
  if (events === dueEvents && snapshot.due !== dueCount) setDue(snapshot.due);
  if (snapshot.words) {
    knownRevision = snapshot.revision;
    const change = snapshotChange(snapshot.words);
    // 确认本地收录不应把隐藏整句的单词增量升级为全量核对。
    if (!change) return;
    if (change === fullHighlightRefresh) known = new Set(snapshot.words);
    else known.add(change.added);
    refreshHighlights(change);
  }
}

const DEFER_WORDS_AT = 512;
// 词形只依赖小写拼写，命中结果则必须按最新词表判断。候选随卡片一起释放。
const matchesKnown = group => {
  if (!known.size) return false;
  const word = group.word;
  if (known.has(word)) return true;
  const forms = group.forms ??= lemmas(word);
  // 首项是刚检查过的原词。
  for (let i = 1; i < forms.length; i++) if (known.has(forms[i])) return true;
  return false;
};
let pendingWords = null;
// 查词期间整句留在原容器内。嵌套查词复用第二个容器，只保留一个返回目标。
const sentenceView = el.srcView, lookupView = $('#lookup-view');
let sourceWords = null;
// 词按钮的类只由拼写组决定。命中变化时整组复用同一个类名。
const wordClass = group => matchesKnown(group) ? 'w known' : 'w';
const setWordClass = (group, name) => {
  group.className = name;
  const spans = group.spans;
  for (let i = 0; i < spans.length; i++) spans[i].className = name;
};

function refreshHighlights(change = fullHighlightRefresh) {
  const saved = backState?.words;
  // 隐藏期间只保留一次新增。多次变化、删除或整表替换在返回时一起核对。
  if (saved && saved !== sourceWords) saved.pending = saved.pending ? fullHighlightRefresh : change;
  if (!sourceWords) return;
  sourceWords.pending = null;
  const groups = sourceWords.groups, added = change.added;
  if (added) {
    // lemmas 只改词尾。单次新增只可能点亮同首字母的未命中组。
    const first = added.charCodeAt(0);
    for (let j = 0; j < groups.length; j++) {
      const group = groups[j];
      if (group.word.charCodeAt(0) !== first || group.className === 'w known') continue;
      // 候选包含原词。空词表建卡时尚未推导，仍先尝试直接命中。
      if (group.forms ? group.forms.includes(added) : matchesKnown(group)) {
        setWordClass(group, 'w known');
      }
    }
    return;
  }
  for (let j = 0; j < groups.length; j++) {
    const group = groups[j];
    const name = wordClass(group);
    if (name !== group.className) setWordClass(group, name);
  }
}

function rememberWord(word) {
  refreshVisibleStats();
  if (known.has(word)) return;
  known.add(word);
  knownChanged({ added: word });
}

// 原文渲染为可点击的单词
function renderSource(capture = false) {
  sourceWords = null;
  if (!/[A-Za-z]/.test(sourceText)) {
    el.srcView.tabIndex = sourceText ? 0 : -1;
    el.srcView.textContent = sourceText;
    return;
  }
  const long = sourceText.length >= DEFER_WORDS_AT;
  // rAF 在绘制前执行。长截图先显示完整纯文本，隔一帧再建逐词节点。
  if (capture && long) {
    el.srcView.tabIndex = 0;
    el.srcView.textContent = sourceText;
    const ticket = pendingWords = {};
    requestAnimationFrame(() => {
      if (pendingWords !== ticket) return;
      requestAnimationFrame(function decorate() {
        if (pendingWords !== ticket) return;
        // 重建节点会清掉刚选中的原文，等用户结束选择再补点词。
        const selection = window.getSelection?.();
        if (selection && !selection.isCollapsed && el.srcView.contains(selection.anchorNode)) {
          document.addEventListener('selectionchange', decorate, { once: true });
          return;
        }
        pendingWords = null;
        renderSource();
      });
    });
    return;
  }
  renderWords();
}

// 两个容器各绑定一次。只响应当前原文中的词，忽略空白处和隐藏的返回目标。
for (const view of [sentenceView, lookupView]) {
  view.onclick = onSourceWord;
  view.addEventListener('focusin', focusWord);
}

function onSourceWord({ target }) {
  if (this !== el.srcView || this.hidden || target.wordStart == null) return;
  lookupWord(target.textContent.replace(/[’']s$/, ''), sentenceAt(sourceText, target.wordStart));
}

function focusWord({ target }) {
  if (target.wordStart == null || this !== el.srcView || this.hidden) return;
  setWordStop(target);
}

function setWordStop(target) {
  if (sourceWords.stop === target) return;
  sourceWords.stop.tabIndex = -1;
  sourceWords.stop = target;
  target.tabIndex = 0;
}

function wordKey(e, word) {
  let target;
  switch (e.key) {
    case 'ArrowLeft': target = word.previousElementSibling; break;
    case 'ArrowRight': target = word.nextElementSibling; break;
    case 'Home': target = el.srcView.firstElementChild; break;
    case 'End': target = el.srcView.lastElementChild; break;
    case 'Enter': case ' ':
      e.preventDefault();
      if (!e.repeat) word.click();
      return;
    default: return;
  }
  e.preventDefault();
  target?.focus();
}

function renderWords() {
  // 沿用 wordTokens 的词形规则，直接生成节点和间隔文本，避免再分配逐段对象。
  const text = sourceText;
  const pattern = new RegExp(WORD_RE);
  const nodes = [];
  const groups = [];
  // 拼写索引只在建卡时使用。大小写变体共享高亮，按钮仍保留原文。
  const spellings = new Map();
  const makeSpan = document.createElement.bind(document, 'span');
  let stop = null, last = 0, match;
  while ((match = pattern.exec(text))) {
    const word = match[0];
    const lower = word.toLowerCase();
    const span = makeSpan();
    let group = spellings.get(lower);
    if (group) group.spans.push(span);
    else {
      group = { word: lower, className: '', forms: null, spans: [span] };
      group.className = wordClass(group);
      groups.push(group);
      spellings.set(lower, group);
    }
    span.className = group.className;
    span.textContent = word;
    span.wordStart = match.index;
    span.setAttribute('role', 'button');
    span.tabIndex = stop ? -1 : 0;
    stop ??= span;
    if (match.index > last) nodes.push(text.slice(last, match.index), span);
    else nodes.push(span);
    last = pattern.lastIndex;
  }
  if (last < text.length) nodes.push(text.slice(last));
  sourceWords = { groups, stop, pending: null };
  el.srcView.tabIndex = -1;
  // 常见长度只跨一次 DOM 边界。超长粘贴分批放入片段，避免超出参数数量限制。
  const batch = 4096;
  if (nodes.length <= batch) {
    el.srcView.replaceChildren(...nodes);
  } else {
    const fragment = document.createDocumentFragment();
    for (let i = 0; i < nodes.length; i += batch) fragment.append(...nodes.slice(i, i + batch));
    el.srcView.replaceChildren(fragment);
  }
}

function renderSourceLanguage() {
  const label = el.srcLanguage;
  const name = ocrNames.get(sourceLanguage);
  label.textContent = name ? msg('detectedLanguage', { language: msg(name) }) : '';
  label.hidden = !name;
}

function setSource(text, app, { capture = false, language = null, words = null, reuse = false } = {}) {
  speech.stop();
  pendingWords = null;
  sourceText = text;
  sourceHasText = text.trim().length > 0;
  if (sourceLanguage !== language) {
    sourceLanguage = language;
    renderSourceLanguage();
  }
  el.src.value = text;
  if (app != null && app !== sourceApp) {
    sourceApp = app;
    el.srcApp.textContent = app || '';
    el.srcApp.hidden = !app;
  }
  // 讲解时原文仍可见。如果在讲解里改写原文，也要保留返回目标。
  const previous = el.srcView;
  el.srcView = backState?.words ? lookupView : sentenceView;
  if (words) {
    sourceWords = words;
    // A new request starts at the first word. Back keeps the saved Tab stop.
    if (reuse) setWordStop(words.groups[0].spans[0]);
    if (words.pending) refreshHighlights(words.pending);
  } else if (!reuse) renderSource(capture);

  // 先准备内容再显示，避免新输入归顶时对旧长句触发布局。
  if (previous !== el.srcView) {
    previous.hidden = true;
    if (previous === lookupView) previous.textContent = '';
    el.srcView.hidden = editing;
    // Only Back restores the old scroll position. A resubmission starts at the top.
    if (previous === lookupView && (!words || reuse)) sentenceView.scrollTop = 0;
  }
}

function setMode(m) {
  mode = m;
  el.chip.hidden = false;
  el.chip.textContent = m === 'translate' || m === 'dict'
    ? (localLabels[m] ??= modeLabel(m)) : modeLabel(m);
  el.chip.classList.toggle('dict', m !== 'translate');
  el.mode.textContent = m === 'dict'
    ? (localLabels.toSentence ??= msg('toSentence'))
    : (localLabels.toDictionary ??= msg('toDictionary'));
  el.tr.classList.toggle('explain', m === 'explain');
}

const setResultActions = (text, targetLang, partial = false) => {
  const trimmed = text?.trim() || '';
  // A snapshot taken mid-stream can still be copied when returning from a lookup.
  completedResult = text == null || partial ? null : { text: trimmed, targetLang };
  el.speakTranslation.disabled = !completedResult?.text;
  el.copy.disabled = !trimmed;
};

// Only a stream or a restored partial result still needs the visible text.
const resultText = () => completedResult?.text ?? el.tr.textContent.trim();

function clearTranslation(restoring = false) {
  if (completedResult && speech.channel === 'translation') speech.stop();
  el.tr.classList.remove('fade');
  clearCopyFeedback();
  // restoreResult 会在同一轮直接写回译文和按钮状态，跳过中间的空白状态。
  if (restoring) return;
  el.tr.textContent = '';
  setResultActions();
  el.explain.disabled = true;
}

// The skeleton follows the request. Queued frames and terminal events need
// the same state even when a new request replaces one still waiting for text.
const setWaiting = waiting => {
  if (waitingForText === waiting) return;
  waitingForText = waiting;
  el.skeleton.hidden = !waiting;
};

const resetResult = ({ keepHits = false, restored = false, retry = false } = {}) => {
  activeRequest = null;
  const failed = lastError !== null;
  lastError = null;
  restoredResult = restored;
  if (!restored) {
    el.result.scrollTop = 0;
    if (!retry) el.srcView.scrollTop = 0;
  }
  setWaiting(!restored);
  if (collectedCount !== undefined) {
    collectedCount = undefined;
    el.collected.hidden = true;
  }
  if (!keepHits && lastHits) {
    lastHits = null;
    el.hits.hidden = true;
  }
  el.tr.setAttribute('aria-busy', restored ? 'false' : 'true');
  pending = '';
  if (failed) {
    el.err.hidden = true;
    setRecoveryVisibility(false, false, false);
  }
  if (retry) {
    // The translation is already empty. Replace the hidden alert on the next outcome.
    hiddenErrorText = true;
    return;
  }
  if (failed || hiddenErrorText) {
    el.err.textContent = '';
    hiddenErrorText = false;
  }
  el.empty.hidden = true;
  el.result.hidden = false;
  el.sourceBox.hidden = false;
  // A failed request already cleared the text, its actions and copy feedback.
  if (!failed) clearTranslation(restored);
};

function flush() {
  if (!pending) return;
  // 译文仅含文本。合并相邻帧，限制每次追加需要复制的旧文本长度。
  const tail = el.tr.lastChild;
  if (tail && tail.length + pending.length <= 4096) tail.appendData(pending);
  else el.tr.append(pending);
  pending = '';
}

function flushFrame() {
  frameQueued = false;
  // Completion or interruption may have drained the queue. A newer request
  // can also have leading whitespace waiting for its first visible text.
  if (pending && !waitingForText) flush();
}

const setHidden = (node, hidden) => {
  if (node.hidden !== hidden) node.hidden = hidden;
};

// These controls start hidden and have one writer. Keep the selected child
// across resets, independently of whether its group is visible.
const recovery = { permission: false, retry: false, actions: false };
const setRecoveryVisibility = (permission, retry, actions) => {
  if (permission !== recovery.permission) {
    recovery.permission = permission;
    el.permissionActions.hidden = !permission;
  }
  if (retry !== recovery.retry) {
    recovery.retry = retry;
    el.retry.hidden = !retry;
  }
  if (actions !== recovery.actions) {
    recovery.actions = actions;
    el.errorActions.hidden = !actions;
  }
};

let selectedRecoveryButton = null;
let recoveryAction;
const renderRecovery = () => {
  const action = recoveryAction;
  let retry = false, permission = false, button = null;
  if (action == null || action === 'settings') {
    retry = !!activeRequest && !editing && sourceHasText;
    if (action === 'settings') button = el.fixSettings;
  } else if (action === 'edit') {
    if (activeRequest && !editing) {
      retry = sourceHasText && sourceText !== activeRequest.text;
      if (!retry) button = el.editSource;
    }
  } else {
    permission = action === 'permission' || action === 'noText';
    if (action === 'capture' || action === 'noText') button = el.recapture;
  }
  if (button !== selectedRecoveryButton) {
    if (selectedRecoveryButton) selectedRecoveryButton.hidden = true;
    if (button) button.hidden = false;
    selectedRecoveryButton = button;
  }
  setRecoveryVisibility(permission, retry, retry || !!button);
};

// Reuse the live alert while editing. Refresh its text on a new error or language change.
const renderError = (first = false) => {
  const { action, text } = errorInfo(lastError);
  el.err.textContent = action === 'clipboard' ? text + ' ' + msg('clipboardHint') : text;
  if (first || recoveryAction !== action) {
    recoveryAction = action;
    renderRecovery();
  }
};

const showError = error => {
  const previous = lastError;
  lastError = typeof error === 'string' ? error : String(error);
  if (!editing) el.result.scrollTop = 0;
  if (previous === null) {
    hiddenErrorText = false;
    pending = '';
    if (completedResult || restoredResult) {
      // A completed or restored result has already left the busy state.
      clearTranslation();
    } else {
      if (!waitingForText) el.tr.textContent = '';
      el.tr.setAttribute('aria-busy', 'false');
      setWaiting(false);
    }
    // A source request already revealed the box in resetResult.
    if (!activeRequest) setHidden(el.sourceBox, true);
    // Replace any hidden text left by a retry before revealing the alert.
    renderError(true);
    el.err.hidden = false;
  } else if (previous !== lastError) {
    // Late deltas and completions are blocked until resetResult.
    renderError();
  }
  if (statusLabel || statusNotice) setStatus();
};

// Clipboard and capture can fail before a source event. Never offer an
// earlier sentence (or an open editor) as the input for that failure.
function beginInput(id, keepMode = false) {
  current = id;
  backState = null;
  el.back.hidden = true;
  if (!keepMode) el.chip.hidden = true;
  setEditing(false);
  resetResult();
}

function renderHits(hits) {
  lastHits = hits;
  el.hits.textContent = '';
  const chips = document.createElement('div');
  chips.className = 'chips';
  hits.slice(0, 8).forEach((h, i) => {
    const c = document.createElement('button');
    c.hitIndex = i;
    c.className = 'hit' + (h.encounters >= 3 ? ' hot' : '');
    c.style.animationDelay = i * 50 + 'ms';
    c.title = msg('encounter', { count: h.encounters });
    c.append(
      elem('b', '', h.word),
      elem('small', '', h.gloss),
      elem('span', 'n', h.encounters),
    );
    if (h.echoed) { c.classList.add('echoed'); c.title += ' · ' + msg('echoed'); }
    c.onclick = () => lookupWord(h.word, sentenceAt(sourceText, sourceText.toLowerCase().indexOf(h.word)));
    chips.append(c);
  });
  el.hits.append(chips);
  el.hits.hidden = false;
}

// A plain sentence needs no word buttons. A deferred capture still does,
// even though both currently contain only a text node.
function canReuseFailedSource(text, capture, saved) {
  if (lastError === null || !text || text !== (saved ? saved.text : sourceText) ||
      pendingWords || sentenceView.contains(document.activeElement)) return false;
  const words = saved ? saved.words : sourceWords;
  if (words) {
    const first = words.groups[0]?.spans[0];
    if (!first || (capture && text.length >= DEFER_WORDS_AT) || (!saved && words.stop !== first)) return false;
  }
  const selection = window.getSelection?.();
  return !selection || selection.isCollapsed;
}

const finishTranslation = e => {
  if (hiddenErrorText) {
    el.err.textContent = '';
    hiddenErrorText = false;
  }
  // A local hit is complete in one event. Only streams need the queued tail.
  const { localText, cached, fromDictionary, fromHistory, targetLang } = e;
  if (localText != null) {
    pending = '';
    el.tr.textContent = localText;
  } else {
    flush();
  }
  el.tr.setAttribute('aria-busy', 'false');
  setWaiting(false);
  if (cached) el.tr.classList.add('fade');
  setResultActions(localText ?? el.tr.textContent, targetLang);
  el.explain.disabled = mode === 'explain' || !sourceHasText;
  setStatus(fromDictionary ? dictionaryStatus : fromHistory ? historyStatus
    : cached ? cachedStatus : timedStatus(e.ms));
};

const failTranslation = (e, sameRequest) => {
  if (curView !== 'main') showView('main');
  // An active request already revealed the result in resetResult.
  if (!sameRequest || (!activeRequest && el.result.hidden)) {
    beginInput(e.id);
    setSource('', '');
  }
  showError(e.message);
};

listen('glance', ({ payload: e }) => {
  // Between clicking Retry and the new ID arriving, the old stream may
  // still have queued events. A restored card also rejects its old stream.
  const sameRequest = e.id === current;
  if (sameRequest ? restoredResult || activeRequest?.id === null : e.id < current) return;
  switch (e.kind) {
    case 'retranslating':
      // Back can win the race with the first event of a word lookup.
      if (restoredResult) current = e.id;
      else if (activeRequest?.id === null) activeRequest.id = current = e.id;
      break;
    case 'recognizing':
      showView('main');
      beginInput(e.id);
      setSource('', '');
      setStatus(() => msg('recognizing'));
      break;
    case 'source': {
      showView('main');
      const capture = e.ocrMs != null;
      // During a lookup the sentence stays mounted. Keep only its words across beginInput.
      const saved = el.srcView === lookupView ? backState : null;
      const reuse = canReuseFailedSource(e.text, capture, saved);
      const keepMode = lastError !== null && mode === e.mode && !el.chip.hidden;
      beginInput(e.id, keepMode);
      updateOcrLabel(e.ocrMs ?? 0);
      setSource(e.text, e.app, {
        capture, language: capture ? e.detectedLanguage : null, reuse, words: reuse ? saved?.words : null,
      });
      if (!keepMode) setMode(e.mode);
      if (e.captureBench) {
        el.tr.setAttribute('aria-busy', 'false');
        setWaiting(false);
        setStatus(() => ocrLabel);
        requestAnimationFrame(() => {
          if (current === e.id && curView === 'main' && !document.hidden && !el.result.hidden
              && !el.srcView.hidden && sourceText === e.text && sourceHasText) {
            invoke('capture_source_frame', { id: e.id });
          }
        });
        break;
      }
      activeRequest = { id: e.id, text: e.text, mode, context: null };
      setStatus(requestStatus);
      break;
    }
    case 'hits':
      if (sameRequest) renderHits(e.hits);
      break;
    case 'collected':
      if (!sameRequest) return;
      rememberWord(e.word);
      collectedCount = e.isNew ? null : e.encounters ?? null;
      renderCollected();
      el.collected.classList.toggle('hot', !e.isNew && e.encounters >= 3);
      el.collected.hidden = false;
      break;
    case 'delta':
      if (!sameRequest || lastError !== null || completedResult) return;
      pending += e.text;
      if (waitingForText) {
        // Preserve leading whitespace without replacing the skeleton with a blank line.
        if (!e.text.trim()) return;
        setWaiting(false);
        // The skeleton covers a fresh result. Only later frames have a tail to merge.
        el.tr.append(pending);
        pending = '';
      } else if (!frameQueued) {
        frameQueued = true;
        requestAnimationFrame(flushFrame);
      }
      break;
    case 'done':
      if (sameRequest && lastError === null && !completedResult) finishTranslation(e);
      break;
    case 'error':
      failTranslation(e, sameRequest);
      break;
  }
});

listen('open-settings', () => openSettings());
listen('open-lexicon', () => openLexicon());
listen('open-review', () => openReview());
listen('review-count', ({ payload }) => {
  dueEvents++;
  if (payload !== dueCount) setDue(payload);
});

const request = async (text, forceMode, context = null, { retry = false } = {}) => {
  if (!text) return;
  resetResult({ keepHits: forceMode === 'explain', retry });
  if (ocrMs) updateOcrLabel(0);
  if (forceMode && !retry) setMode(forceMode);
  setStatus(requestStatus);
  // Keep the same shape as a source request, with a fresh identity for late replies.
  const attempt = { id: null, text, mode, context };
  activeRequest = attempt;
  try {
    const id = await invoke('retranslate', { text, mode, context });
    // Local hits and even errors can precede the command response.
    if (activeRequest === attempt && attempt.id === null && id > current) attempt.id = current = id;
  } catch {
    if (activeRequest === attempt && attempt.id === null) showError('requestFailed');
  }
};

const retranslate = (forceMode) => {
  const text = (editing ? el.src.value : sourceText).trim();
  if (editing) setSource(text);
  const context = activeRequest?.mode === 'dict' && !forceMode && activeRequest.text === text
    ? activeRequest.context : null;
  return request(text, forceMode, context);
};

function retryRequest() {
  if (lastError === null || curView !== 'main' || !activeRequest || !recovery.retry) return;
  const { text, mode, context } = activeRequest;
  const result = sourceText === text ? request(text, mode, context, { retry: true }) : retranslate();
  el.tr.focus({ preventScroll: true });
  return result;
}

function snapshot() {
  const active = document.activeElement;
  return {
    wordButton: active === sourceWords?.stop ? active : null, hitIndex: active?.hitIndex,
    fromExplain: active === el.explain,
    text: sourceText, app: sourceApp, language: sourceLanguage, words: sourceWords, mode,
    failure: el.err.hidden ? null : { message: lastError, request: activeRequest },
    tr: el.tr.textContent + pending, hits: lastHits,
    partial: !completedResult, targetLang: completedResult?.targetLang,
    top: el.result.scrollTop, sourceTop: el.srcView.scrollTop,
  };
}

// 点单词：带语境查词典，可一键返回整句
function lookupWord(word, context) {
  if (!word) return;
  if (!backState && mode !== 'dict') backState = snapshot();
  el.back.hidden = !backState;
  setSource(word);
  request(word, 'dict', context);
  (backState ? el.back : el.tr).focus({ preventScroll: true });
}

function restoreResult(b, status) {
  backState = null;
  el.back.hidden = true;
  invoke('cancel');
  resetResult({ restored: true });
  if (editing) setEditing(false);
  setSource(b.text, b.app, { language: b.language, words: b.words });
  setMode(b.mode);
  el.tr.textContent = b.tr; el.tr.classList.add('fade');
  if (b.hits) renderHits(b.hits);
  setResultActions(b.tr, b.targetLang, b.partial);
  el.explain.disabled = b.mode === 'explain' || !sourceHasText;
  if (b.failure) {
    activeRequest = b.failure.request;
    showError(b.failure.message);
  } else setStatus(status);
  let target = el.tr;
  if (b.wordButton) target = b.wordButton;
  else if (b.hitIndex != null) target = el.hits.firstElementChild?.children[b.hitIndex] ?? el.tr;
  else if (b.fromExplain && !el.explain.disabled) target = el.explain;
  target.focus({ preventScroll: true });
  // 必须在原文、译文和命中词都装回后恢复，避免被临时的短内容截断。
  el.srcView.scrollTop = b.sourceTop ?? 0;
  el.result.scrollTop = b.top ?? 0;
}

el.back.onclick = () => {
  if (backState) restoreResult(backState, () => '');
};

// Update the binding with the action so the next language change writes it once.
function setActionLabel(label, key) {
  if (label.dataset.i18n !== key) label.dataset.i18n = key;
  label.textContent = msg(key);
}

let copyFeedback = null;
function setCopyLabel(key) {
  const { label } = copyFeedback;
  if (label) setActionLabel(label, key);
  el.copy.classList.toggle('done', key === 'copied');
}
function clearCopyFeedback() {
  if (!copyFeedback) return;
  setCopyLabel('copyTranslation');
  copyFeedback = null;
}

async function copyText(text, btn) {
  if (!text) return;
  if (!btn) return invoke('copy', { text }).catch(() => {});
  clearCopyFeedback();
  const attempt = { label: btn.querySelector('span') };
  copyFeedback = attempt;
  let key = 'copied';
  try { await invoke('copy', { text }); }
  catch { key = 'copyFailed'; }
  // A later copy or a new result supersedes both the reply and its timer.
  if (copyFeedback !== attempt) return;
  setCopyLabel(key);
  setTimeout(() => { if (copyFeedback === attempt) clearCopyFeedback(); }, 1200);
}

function setEditing(on) {
  if (editing === on) return;
  editing = on;
  el.src.hidden = el.retr.hidden = !on;
  el.srcView.hidden = on;
  setActionLabel(el.edit, on ? 'done' : 'edit');
}

function toggleEdit(on = !editing) {
  setEditing(on);
  if (on) el.src.focus();
  else {
    // 未修改时保留已挂载的原文，长截图也沿用原来的延迟分词任务。
    if (el.src.value === sourceText) speech.stop();
    else setSource(el.src.value);
    el.edit.focus();
  }
  if (lastError !== null) renderRecovery();
}

// ---------- 朗读：macOS 原生 speechSynthesis ----------
const speech = window.GlanceSpeech.createQueue({
  guessLanguage: guessSpeechLang,
  onChange: syncSpeakBtn,
  onError: () => showNotice('speechFailed'),
});
function showNotice(key) {
  statusNotice = key;
  renderStatus();
}
// Playback only changes one button at a time. Locale and shortcut changes refresh both.
function syncSpeakBtn(changed) {
  if (changed === 'listening' || changed === 'pairs' || changed === 'shadow') return;
  if (changed !== 'translation') {
    const speaking = speech.channel === 'source';
    el.speak.classList.toggle('on', speaking);
    el.speak.textContent = speaking ? msg('stop') : msg('speak');
    el.speak.setAttribute('aria-label', speaking ? msg('stopReading') : msg('speakLabel'));
    el.speak.title = speaking ? msg('stopReading') : msg('speakTip');
  }
  if (changed === 'source') return;
  const reading = speech.channel === 'translation';
  const button = el.speakTranslation;
  const shortcut = !registeredHotkeys.has(speakHotkey);
  button.classList.toggle('on', reading);
  button.textContent = reading ? msg('stop') : msg('speakTranslation');
  button.setAttribute('aria-label', reading ? msg('stopTranslation') : msg('speakTranslationLabel'));
  if (!changed) button.setAttribute('aria-keyshortcuts', shortcut ? 'Meta+Shift+S' : '');
  button.title = reading ? msg('stopTranslation') : shortcut ? msg('speakTranslationTip') : msg('speakTranslationLabel');
}
function speak(channel) {
  if (curView !== 'main' || document.hidden) return;
  if (speech.channel === channel) { speech.stop(); return; }
  const translation = channel === 'translation';
  if (translation && !completedResult?.text) return;
  if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) {
    showNotice('noSpeech');
    return;
  }
  const text = translation ? completedResult.text : (editing ? el.src.value : sourceText).trim();
  if (!text) { showNotice('noSource'); return; }
  if (statusNotice) showNotice('');
  speech.start(text, { channel, targetLang: translation ? completedResult.targetLang : undefined });
}
el.speak.onclick = () => speak('source');
el.speakTranslation.onclick = () => speak('translation');
el.src.oninput = () => {
  speech.stop();
  sourceLanguage = null;
  renderSourceLanguage();
};
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { speech.clear(); stopRecording(); }
  else {
    refreshLexDay();
    refreshMasteredDay();
  }
});
window.addEventListener('pagehide', speech.clear);

// ---------- 手动收词：划词短语 / 短原文直接进遇见本 ----------
el.collect.onclick = async () => {
  const sel = window.getSelection();
  let word = '';
  // 只有真正划在原文区里的选词才算数
  if (sel && !sel.isCollapsed && el.srcView.hidden === false) {
    const t = sel.toString().trim();
    if (t) {
      for (let i = 0; i < sel.rangeCount; i++) {
        if (el.srcView.contains(sel.getRangeAt(i).commonAncestorContainer)) { word = t; break; }
      }
    }
  }
  // 没划词：词典模式或短原文（≤4 词）整条收
  if (!word && (mode === 'dict' || sourceText.trim().split(/\s+/).filter(Boolean).length <= 4)) {
    word = sourceText.trim();
  }
  if (!word) {
    setStatus(() => msg('selectWord'));
    return;
  }
  try {
    const e = await invoke('lexicon_add_manual', {
      word,
      gloss: resultText(),
      sentence: sourceText.trim(),
      app: sourceApp,
    });
    rememberWord(e.word);
    collectedCount = null;
    renderCollected();
    el.collected.classList.remove('hot');
    el.collected.hidden = false;
  } catch (err) {
    setStatus(() => errorText(err));
  }
};

const hideWindow = () => { stopRecording(); speech.clear(); invoke('hide_window'); };

// ---------- 快捷方案切换：>1 个模型方案时出现在底栏 ----------
function renderProfileQuick() {
  el.profileQuick.hidden = profiles.length <= 1;
  el.profileQuick.textContent = '';
  for (const p of profiles) {
    const o = document.createElement('option');
    o.value = p.id;
    o.textContent = profileLabel(p);
    el.profileQuick.append(o);
  }
  el.profileQuick.value = activeProfileId;
}
el.profileQuick.onchange = async () => {
  const id = el.profileQuick.value;
  if (id === activeProfileId) return;
  try {
    const cfg = await invoke('switch_profile', { id });
    model = cfg.model;
    syncProfilesFromConfig(cfg);
    setStatus(() => msg('switched', { name: profileName }));
    // 一键重译：切换方案后当前原文立刻用新方案再翻一遍
    if (sourceText.trim()) retranslate();
  } catch (err) {
    setStatus(() => errorText(err));
    el.profileQuick.value = activeProfileId;
  }
};

// ---------- 按钮 ----------
$('#btn-capture').onclick = () => invoke('capture_now');
$('#btn-close').onclick = hideWindow;
el.lensButton.onclick = () => invoke('lens_toggle');
$('#btn-book').onclick = () => (el.lexicon.hidden ? openLexicon() : showView('main'));
$('#btn-settings').onclick = () => (el.settings.hidden ? openSettings() : showView('main'));
el.retry.onclick = retryRequest;
el.editSource.onclick = () => toggleEdit(true);
el.copy.onclick = () => copyText(resultText(), el.copy);
el.explain.onclick = () => {
  if (!backState) backState = snapshot();
  el.back.hidden = false;
  request(sourceText.trim(), 'explain');
  el.back.focus();
};
$('#btn-copy-src').onclick = () => copyText(sourceText.trim());
el.retr.onclick = () => { toggleEdit(false); retranslate(); };
el.edit.onclick = () => toggleEdit();
el.mode.onclick = () => retranslate(mode === 'dict' ? 'translate' : 'dict');

const pinButton = $('#btn-pin');
// Mirror the initial HTML and update both flags together, without reading the DOM.
let pinBusy = true;
const setPin = (value) => {
  if (typeof value !== 'boolean') throw new TypeError('pinFailed');
  // The initial HTML already represents an unpinned window.
  const changed = !!pinned !== value;
  pinned = value;
  if (!changed) return;
  pinButton.setAttribute('aria-pressed', value ? 'true' : 'false');
  const key = value ? 'unpinTip' : 'pinTip';
  pinButton.setAttribute('data-i18n-title', key);
  pinButton.title = value
    ? (localLabels.unpinTip ??= msg(key))
    : (localLabels.pinTip ??= msg(key));
};
const changePin = async () => {
  pinButton.disabled = pinBusy = true;
  try {
    if (pinned === null) setPin(await invoke('is_pinned'));
    const next = !pinned;
    await invoke('set_pinned', { pinned: next });
    setPin(next);
    if (statusNotice === 'pinFailed') showNotice('');
  } catch {
    showNotice('pinFailed');
  } finally {
    pinButton.disabled = pinBusy = false;
  }
};
pinButton.onclick = () => {
  if (!pinBusy) return changePin();
};

// ---------- 快捷键 ----------
// 焦点在 input/textarea/select 里时，除 Esc 与 ⌘↩ 外快捷键全部让位（不抢输入语义）；
// Esc 走分层解析：弹层/编辑器 → 返回整句 → 回主视图 → 隐藏窗口，一层只退一步。
const shortcutDocument = document;
const shortcutBody = shortcutDocument.body;
shortcutDocument.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
  if (recording) { recordKeydown(e); return; }
  // Let modified global chords pass through without firing any local action.
  if (e.altKey) return;
  const { metaKey, ctrlKey } = e;
  if (metaKey && ctrlKey) return;
  const meta = metaKey || ctrlKey;
  const key = e.key;
  if (meta && (key === 'p' || key === 'P')) {
    if (e.shiftKey) return;
    // P has no editor exceptions. Check live focus even on repeats and busy presses.
    const active = shortcutDocument.activeElement;
    // Only the regions themselves can skip the tag check. srcView follows word lookups.
    if (active && active !== shortcutBody && active !== el.tr && active !== el.srcView) {
      const tag = active.tagName;
      if (tag !== 'BUTTON' && tag !== 'DIV' && isEditableTarget(tag)) return;
    }
    e.preventDefault();
    if (!pinBusy && !e.repeat) changePin();
    return;
  }
  if (curView === 'settings' && meta && (key === 'f' || key === 'F') && !e.shiftKey) {
    e.preventDefault();
    if (!applyingSettings) {
      settingsSearch.focus();
      settingsSearch.select();
    }
    return;
  }
  // Check live focus even on repeats. The page body needs no DOM tag lookup.
  const active = shortcutDocument.activeElement;
  const activeTag = active === shortcutBody ? 'BODY' : active?.tagName;
  const editor = curView === 'review' ? rvGoal : curView === 'stats' ? statsGoal : null;
  // Holding Return after a save must not reopen the editor or cycle presets.
  if (editor && e.repeat && key === 'Enter' &&
      (active === editor.edit || active === editor.save || active === $('#rv-stats'))) {
    e.preventDefault();
    return;
  }
  if (editor?.open && !meta && (key === 'Escape' || (key === 'Enter' && active === editor.input))) {
    e.preventDefault();
    if (!e.repeat && !editor.save.disabled) {
      if (key === 'Escape') editor.toggle(false);
      else editor.submit();
    }
    return;
  }
  if (activeTag && activeTag !== 'BODY' && activeTag !== 'BUTTON' &&
      shouldSuppressShortcut(activeTag, key, meta)) return;
  handleViewKey(e, active, activeTag, meta);
});

function handleViewKey(e, active, activeTag, meta) {
  const k = e.key.toLowerCase();
  if (curView === 'pairs' && !meta && !e.shiftKey && !e.isComposing && /^[12]$/.test(k)) {
    e.preventDefault();
    if (!e.repeat) pairs.choose(Number(k) - 1);
    return;
  }
  if ((curView === 'collocation' || curView === 'listening') && !meta && !e.shiftKey && !e.isComposing && /^[123]$/.test(k)) {
    e.preventDefault();
    if (!e.repeat) (curView === 'listening' ? listening : collocations).choose(Number(k) - 1);
    return;
  }
  if (['parts', 'stories', 'families', 'race', 'grammar', 'clinic', 'collocation', 'listening', 'pairs', 'shadow', 'role', 'checkIn', 'planner', 'reader', 'timed', 'article', 'achievements', 'writing', 'guess', 'leech', 'causes', 'exam', 'vocab', 'confusion'].includes(curView) && e.repeat && (k === 'enter' || k === ' ')) {
    e.preventDefault();
    return;
  }
  // Holding Enter to preview must not also activate the newly focused Add button.
  if (curView === 'lexicon' && e.repeat && (k === 'enter' || k === ' ') && active === $('#word-apply')) {
    e.preventDefault();
    return;
  }
  // 回响视图内的单键操作：空格揭晓 / ←→ 翻遇见记录 / 1-4 评分
  if (curView === 'review' && !meta && !e.shiftKey && !focusBlocked()) {
    if (e.key === ' ' && rvCur && !rvRevealed && activeTag !== 'BUTTON') {
      e.preventDefault();
      if (!e.repeat) reveal();
      return;
    }
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') &&
        (rvFocus?.cause ? rvFocus.cause === 'context' : rvMode === 'cloze') && rvSights.length > 1) {
      e.preventDefault(); cycleSight(e.key === 'ArrowRight' ? 1 : -1); return;
    }
    if (rvRevealed && !rvPractice) {
      const g = ECHO_GRADES.find((x) => x.key === e.key);
      if (g) { e.preventDefault(); if (!e.repeat) grade(g.id); return; }
    }
  }
  if (e.key === 'Escape' && !meta) {
    e.preventDefault();
    if (e.repeat) return;
    if (curView === 'review' && (hasScopedQueue() || rvFocus || rvTimed || rvTraining)) {
      $('#rv-quit').click();
      return;
    }
    if (curView === 'parts') return wordParts.back();
    if (curView === 'stories') return $('#stories-back').click();
    if (curView === 'families') return $('#families-back').click();
    if (curView === 'race') return spellingRace.back();
    if (curView === 'reader') return reader.back();
    if (['wrong', 'mastered', 'tomorrow', 'sentence', 'guess', 'leech', 'causes', 'grammar', 'clinic', 'collocation', 'listening', 'pairs', 'shadow', 'role', 'checkIn', 'planner', 'timed', 'article', 'achievements', 'writing', 'exam', 'vocab', 'confusion'].includes(curView)) {
      openLexicon();
      return;
    }
    if (curView === 'lexicon' && lexTab === 'history' && (histPending || histPicking || histClearTimer)) {
      if (histPending) dismissHistAction();
      else if (histPicking) setHistPicking(false);
      else disarmHistClear();
      return;
    }
    if (curView === 'stats' && backlogPanel.escape()) return;
    if (curView === 'lexicon' && (reviewDecks.escape() || importHistory.escape() || bookMerge.escape())) return;
    if (curView === 'lexicon' && (pendingWordId !== null || filePreview || !pastePanel.hidden)) {
      $('#word-cancel').click();
      return;
    }
    if (curView === 'lexicon' && lexBatch && el.restoreBar.hidden) {
      finishTagSelection();
      return;
    }
    if (curView === 'settings' && !transferUI.preview.hidden) {
      $('#settings-discard').click();
      return;
    }
    if (curView === 'settings' && settingsSearch.value) {
      clearSettingsSearch(true);
      return;
    }
    switch (resolveEscAction({
      editorOpen: curView === 'main' && editing,
      modalOpen: curView === 'lexicon' && !el.restoreBar.hidden,
      view: curView,
      drilledDown: curView === 'main' && !!backState,
    })) {
      case 'close-overlay':
        if (curView === 'lexicon') $('#restore-cancel').click();
        else if (curView === 'report' || curView === 'stats') openLexicon();
        else toggleEdit(false);
        break;
      case 'back-to-sentence': el.back.click(); break;
      case 'back-to-main': showView('main'); break;
      default: hideWindow();
    }
    return;
  }
  if (e.shiftKey) {
    if (!meta && curView === 'lexicon' && lexTab === 'history' && histPicking) {
      moveHistory(e, active);
      return;
    }
    // An existing user-defined global binding takes precedence over this local one.
    if (meta && k === 's' && curView === 'main' && !el.speakTranslation.disabled &&
        !registeredHotkeys.has(e.metaKey ? speakHotkey : 'Control+Shift+S')) {
      e.preventDefault();
      if (!e.repeat) speak('translation');
    }
    return;
  }
  if (!meta && curView === 'main' && active?.classList.contains('w')) {
    wordKey(e, active);
    return;
  }
  if (!meta && curView === 'lexicon') {
    navigateLibrary(e, active);
    return;
  }
  if (meta && e.key === 'Enter' && curView === 'main' && (active === el.src || recovery.retry)) {
    e.preventDefault();
    if (e.repeat) return;
    if (active === el.src) { toggleEdit(false); retranslate(); }
    else retryRequest();
    return;
  }
  if (!meta) return;
  if (curView === 'lexicon' && lexTab === 'words' && (e.key === 'Home' || e.key === 'End')) {
    if (!lexGrouped && lexResults.length > LEX_PAGE_SIZE && currentEntry && active === currentEntry.firstElementChild &&
        wordEdgeAvailable(e.metaKey, e.key) && window.getSelection?.()?.isCollapsed !== false) {
      e.preventDefault();
      jumpWordEdge(e.key === 'Home');
    }
    return;
  }
  if (k === 'a' && curView === 'lexicon' && histPicking && !histBusy && !histPending &&
      (active === histAll || active?.closest?.('.hist-item')) &&
      histAllKeys.some(key => e[key.modifier]) && window.getSelection?.()?.isCollapsed !== false) {
    e.preventDefault();
    if (!e.repeat) setAllHistSelected(true);
    return;
  }
  // ⌘1 翻译结果 / ⌘2 遇见本 / ⌘3 回响复习 / ⌘4 历史记录
  const v = viewForShortcut(k);
  if (v) { e.preventDefault(); goView(v); return; }
  if (k === 'r') { e.preventDefault(); invoke('capture_now'); }
  else if (k === 'b') { e.preventDefault(); curView === 'lexicon' ? showView('main') : openLexicon(); }
  else if (k === 'e' && curView === 'main') { e.preventDefault(); if (!el.explain.disabled) el.explain.click(); }
  else if (k === 's') { e.preventDefault(); if (curView === 'main' && !e.repeat) speak('source'); }
  else if (e.key === ',') { e.preventDefault(); openSettings(); }
  else if (k === 'c') {
    // 没有选中文字时，⌘C 直接复制整段译文
    const sel = window.getSelection()?.toString();
    if (!sel && !el.copy.disabled) { e.preventDefault(); copyText(resultText(), el.copy); }
  } else if (k === 'f' && (curView === 'lexicon' || curView === 'mastered')) {
    e.preventDefault();
    (curView === 'lexicon' ? el.lexSearch : masteredSearch).focus();
  }
}

// ---------- 视图 ----------
let mainReturn = null;
function showView(v) {
  navigationId++;
  const previous = curView;
  if (previous !== v) mistakes.clear();
  if (previous === 'causes' && previous !== v) mistakes.leave();
  if (previous === 'main' && v !== 'main') {
    mainReturn = document.activeElement;
    studyPlans.leaveHome();
  }
  if (curView === 'settings') { stopRecording(); resetTransfer(); clearSettingsSearch(); }
  if (previous === 'lexicon' && v !== previous) {
    reviewDecks.close();
    setLexDayTimer(0);
    resetTagSelection();
    resetLexCopy();
    clearBookTransfer();
    resetHistory();
  }
  if (previous === 'review' && v !== previous) clearReview();
  if (previous === 'confusion' && v !== previous) confusion.leave();
  if (previous === 'vocab' && v !== previous) vocab.leave();
  if (previous === 'exam' && v !== previous) exam.leave();
  if (previous === 'writing' && v !== previous) writing.leave();
  if (previous === 'guess' && v !== previous) guess.leave();
  if (previous === 'leech' && v !== previous) leech.leave();
  if (previous === 'sentence' && v !== previous) sentencePractice.leave();
  if (previous === 'grammar' && v !== previous) grammar.leave();
  if (previous === 'clinic' && v !== previous) clinic.leave();
  if (previous === 'parts' && v !== previous) wordParts.leave();
  if (previous === 'stories' && v !== previous) rootStories.leave();
  if (previous === 'families' && v !== previous) familyExplorer.leave();
  if (previous === 'race' && v !== previous) spellingRace.leave();
  if (previous === 'collocation' && v !== previous) collocations.leave();
  if (previous === 'role' && v !== previous) role.leave();
  if (previous === 'pairs' && v !== previous) pairs.leave();
  if (previous === 'shadow' && v !== previous) shadow.leave();
  if (previous === 'listening' && v !== previous) listening.leave();
  if (previous === 'timed' && v !== previous) timed.leave();
  if (previous === 'reader' && v !== previous) reader.leave();
  if (previous === 'article' && v !== previous) article.leave();
  if (previous === 'checkIn' && v !== previous) checkIns.leave();
  if (previous === 'achievements' && v !== previous) achievements.leave();
  if (previous === 'planner' && v !== previous) reviewPlanner.leave();
  if (previous === 'tomorrow' && v !== previous) {
    tomorrowBook = null;
    $('#tomorrow-rows').replaceChildren();
  }
  if (previous === 'mastered' && v !== previous) {
    clearTimeout(masteredBook?.timer);
    masteredBook = null;
    renderMasteredRows([]);
  }
  if (previous === 'stats' && v !== previous) {
    calibrationPanel.leave();
    backlogPanel.leave();
    studyPlans.leaveStats();
    clearTimeout(statsDayTimer);
    clearTimeout(statsQueues?.timer);
  }
  if (previous === 'report' && v !== previous) {
    weeklyReportRequest++;
    weeklyViewData = weeklyData = null;
  }
  if (v !== 'main') speech.stop();
  curView = v;
  const bookViews = ['lexicon', 'wrong', 'mastered', 'tomorrow', 'sentence', 'grammar', 'clinic', 'guess', 'leech', 'causes', 'parts', 'stories', 'families', 'race', 'collocation', 'listening', 'pairs', 'shadow', 'role', 'checkIn', 'planner', 'reader', 'timed', 'article', 'achievements', 'writing', 'exam', 'vocab', 'confusion'];
  for (const k of ['main', 'settings', ...bookViews, 'review', 'report', 'stats']) el[k].hidden = v !== k;
  const inBook = bookViews.includes(v);
  $('#btn-book').classList.toggle('on', inBook);
  $('#btn-book').setAttribute('aria-pressed', String(inBook));
  $('#btn-settings').setAttribute('aria-pressed', String(v === 'settings'));
  if (v === 'main' && previous !== v) {
    studyPlans.refreshHome();
    let target = mainReturn;
    mainReturn = null;
    const guideVisible = el.result.hidden && !el.onboarding.hidden;
    if (target === el.setup && (target.hidden || !guideVisible)) {
      target = guideVisible && !el.onbActions.hidden ? guidePanel.open : null;
      target?.focus();
    } else if (isPermissionControl(guidePanel, target) && (!guideVisible || el.onbActions.hidden)) {
      target = guideVisible && needsSetup ? el.setup : null;
      target?.focus();
    } else target?.focus({ preventScroll: true });
    if (!target || document.activeElement !== target || target === document.body) {
      (el.result.hidden ? $('#btn-capture') : el.tr).focus({ preventScroll: true });
    }
  }
  if (v === 'report') $('#report-back').focus();
}

// ⌘1-4 / ⌘, 直达视图：⌘2 遇见本词条、⌘4 直达历史页签
function goView(v) {
  if (v === 'lexicon') { setLexTab('words'); openLexicon(); }
  else if (v === 'history' && curView === 'lexicon') {
    // The book is already available. Enter the same loading state as a tab click.
    navigationId++;
    $('#tab-history').focus();
    setLexTab('history', { render: true });
  } else if (v === 'history') { setLexTab('history'); openLexicon(); }
  else if (v === 'review') openReview();
  else if (v === 'settings') openSettings();
  else showView('main');
}

// ---------- 首次运行引导 ----------
let emptyPanel = el.loading;
function renderEmpty() {
  // Clipboard translation can start before the optional screen check settles.
  let next = el.emptyDefault;
  if (needsSetup === null) next = el.loading;
  else if (el.result.hidden && (needsSetup || screenPerm !== true)) next = el.onboarding;
  if (next === emptyPanel) return;
  emptyPanel.hidden = true;
  next.hidden = false;
  emptyPanel = next;
}

function syncSetup(config) {
  needsSetup = !config || (!config.api_key && !isLocalEndpoint(config.base_url));
  el.setupError.hidden = !!config;
  el.setup.hidden = !needsSetup;
  $('#onb-key-tag').hidden = needsSetup;
  $('#onb-model-help').hidden = !needsSetup;
  $('#onb-clipboard').hidden = needsSetup;
  if (config) renderHotkeys(config);
  renderEmpty();
}

// The guide and empty state share a binding, but own separate rows of keycaps.
const hotkeyHints = [
  { rows: [el.onbHotkey, $('#empty-capture')], enabled: [$('#onb-capture-keys'), $('#empty-select')],
    fallback: [$('#onb-capture-menu'), $('#empty-menu')] },
  { rows: [$('#onb-clipboard-keys'), $('#empty-clipboard')], enabled: [$('#onb-clipboard-shortcut')],
    fallback: [$('#onb-clipboard-menu')] },
  { rows: [$('#empty-lens')], enabled: [], fallback: [] },
];
const lensHint = hotkeyHints[2];
const spareKeycaps = [];
let hintLocale;

function makeKeycap(glyph) {
  const cap = spareKeycaps.pop() ?? document.createElement('kbd');
  cap.textContent = glyph;
  return cap;
}

function updateHotkeyHint(hint, key) {
  const glyphs = hotkeyGlyphs(key);
  for (const row of hint.rows) {
    while (row.children.length > glyphs.length) {
      const cap = row.lastElementChild;
      cap.remove();
      // Reuse empty nodes across clears and restores. Five rows, at most four modifiers plus a key each.
      if (spareKeycaps.length < 25) {
        cap.textContent = '';
        spareKeycaps.push(cap);
      }
    }
    const caps = row.children;
    for (let i = 0; i < caps.length; i++) {
      if (caps[i].textContent !== glyphs[i]) caps[i].textContent = glyphs[i];
    }
    if (caps.length < glyphs.length) row.append(...glyphs.slice(caps.length).map(makeKeycap));
  }
  if (hint.key === undefined || !!key !== !!hint.key) {
    for (const row of hint.rows) row.hidden = !key;
    for (const node of hint.enabled) node.hidden = !key;
    for (const node of hint.fallback) node.hidden = !!key;
  }
  hint.key = key;
  hint.canonical = normalizeHotkey(key);
  if (hint === lensHint) hint.label = glyphs.join('');
}

// Compare after masking native failures. A retry can change the visible binding
// without changing the saved configuration. Drafts never enter this path.
function renderHotkeys(config) {
  if (config) activeHotkeys = hotkeyRows.map(({ input }, i) => config[input.name] ?? defaultHotkeys[i]);
  const previousLens = lensHint.key;
  let changed = false;
  hotkeyHints.forEach((hint, slot) => {
    const failed = hotkeyNotice === 'hotkeyRestoreFailed' || inactiveHotkeys.some(error => error.endsWith(':' + slot));
    const key = failed ? '' : activeHotkeys[slot];
    if (hint.key === key) return;
    updateHotkeyHint(hint, key);
    changed = true;
  });
  const previousKeys = registeredHotkeys;
  if (changed) registeredHotkeys = new Set(hotkeyHints.map(hint => hint.canonical));
  refreshHotkeyLabels(previousKeys, previousLens);
}

// A locale change doesn't register shortcuts or change their availability.
function refreshHotkeyLabels(previousKeys, previousLens) {
  const relabel = hintLocale !== i18n.locale;
  if (!relabel && previousKeys === registeredHotkeys) return;
  const wasBound = previousKeys.has(speakHotkey);
  if (curView === 'lexicon') {
    if (lexTab === 'history') syncHistoryKeys();
    else syncWordKeys();
  }
  // i18n.apply already translated the idle buttons. Reapply only the
  // overrides for playback or a shortcut claimed by a global binding.
  if (wasBound !== registeredHotkeys.has(speakHotkey) || (relabel && (wasBound || speech.channel))) {
    syncSpeakBtn();
  }
  if (relabel || previousLens !== lensHint.key) {
    el.lensButton.title = lensHint.label ? msg('lens') + ' ' + lensHint.label : msg('lens');
  }
  hintLocale = i18n.locale;
}

// Within the guide, only opening System Settings can request screen access.
const permissionPanels = [
  ['onb', $('#onb-perm-open'), $('#onb-perm-reveal')],
  ['top', $('#btn-top-open-perm'), $('#btn-top-reveal-app')],
  ['diag', $('#btn-open-perm'), $('#btn-reveal-app')],
].map(([name, open, reveal]) => ({
  open, reveal, tag: $('#' + name + '-perm'), check: $('#' + name + '-recheck'),
  feedback: $('#' + name + '-perm-msg'), notice: null,
}));
const [guidePanel, bannerPanel, diagnosticsPanel] = permissionPanels;
const permissionButtons = [];

const needsPermissionHelp = value => value === false || value === 'unknown';

function isPermissionControl(panel, target) {
  return target === panel.open || target === panel.reveal || target === panel.check;
}

let permissionBusy = false;
function setPermissionBusy(busy) {
  permissionBusy = busy;
  const value = String(busy);
  for (const button of permissionButtons) button.setAttribute('aria-disabled', value);
}

function permissionNotice(panel, key, error = false) {
  if (!key && !panel.notice) return;
  panel.notice = key;
  setHidden(panel.feedback, !key);
  panel.feedback.textContent = key ? msg(key) : '';
  panel.feedback.classList.toggle('bad', error);
}

function restorePermissionFocus(focused) {
  if (curView === 'main' && el.result.hidden && isPermissionControl(guidePanel, focused)) {
    (needsSetup ? el.setup : $('#btn-capture')).focus();
  } else if (curView === 'settings') {
    if (isPermissionControl(bannerPanel, focused)) el.uiLang.focus();
    else if (isPermissionControl(diagnosticsPanel, focused)) diagnosticsPanel.check.focus();
  }
}

function renderPermission(previous = screenPerm) {
  const { label, ok } = screenPermissionStatus(screenPerm);
  const granted = ok === true, denied = ok === false;
  const grantChanged = granted !== (previous === true);
  const denialChanged = denied !== (previous === false);
  // A failed read and a denial offer the same controls but have different labels.
  const help = needsPermissionHelp(screenPerm);
  const helpChanged = help !== needsPermissionHelp(previous);
  const focused = helpChanged && !help && document.activeElement;
  for (const panel of permissionPanels) {
    panel.tag.textContent = label;
    if (grantChanged && denialChanged) {
      panel.tag.classList.replace(granted ? 'bad' : 'ok', granted ? 'ok' : 'bad');
    } else if (grantChanged) panel.tag.classList.toggle('ok', granted);
    else if (denialChanged) panel.tag.classList.toggle('bad', denied);
    if (panel.notice) {
      if (previous === screenPerm) panel.feedback.textContent = msg(panel.notice);
      else if (panel !== manualCheck) permissionNotice(panel, null);
    }
  }
  if (helpChanged) {
    // The guide and banner hide their entire action group. Diagnostics keeps Check Again.
    el.onbActions.hidden = el.permBanner.hidden = !help;
    diagnosticsPanel.open.hidden = diagnosticsPanel.reveal.hidden = !help;
  }
  if (grantChanged) {
    el.onbCapture.hidden = !granted;
    renderEmpty();
  }
  if (focused) restorePermissionFocus(focused);
}

async function refreshPermission(source) {
  const request = ++permissionRequest;
  if (source) {
    manualCheck = source;
    setPermissionBusy(true);
    permissionNotice(source, 'checking');
  }
  let value;
  try { value = await invoke('check_screen_permission'); } catch { value = null; }
  // A focus event can supersede a manual check while System Settings closes.
  if (request !== permissionRequest) return;
  const next = typeof value === 'boolean' ? value : 'unknown';
  if (next !== screenPerm) {
    const previous = screenPerm;
    screenPerm = next;
    permissionRevision++;
    renderPermission(previous);
  }
  if (manualCheck) {
    setPermissionBusy(false);
    // Keep an actionable next step when a recheck still fails.
    if (screenPerm === false) permissionNotice(manualCheck, 'permissionStillDenied', true);
    else if (screenPerm === 'unknown') permissionNotice(manualCheck, 'checkFailed', true);
    else permissionNotice(manualCheck, null);
    manualCheck = null;
  }
}

const openPermSettings = () => invoke('open_screen_permission_settings');
const revealApp = () => invoke('reveal_app_in_finder');
const initialPermissionLabel = screenPermissionStatus(screenPerm).label;
for (const panel of permissionPanels) {
  // Keep these live regions out of the static translation pass during a locale switch.
  panel.tag.textContent = initialPermissionLabel;
  permissionButtons.push(panel.open, panel.reveal, panel.check);
  panel.check.onclick = () => {
    if (!permissionBusy && (panel === diagnosticsPanel || needsPermissionHelp(screenPerm))) {
      return refreshPermission(panel);
    }
  };
  async function run(action, failure, success) {
    if (permissionBusy || !needsPermissionHelp(screenPerm)) return;
    const revision = permissionRevision;
    setPermissionBusy(true);
    permissionNotice(panel, null);
    try {
      await action();
      if (revision === permissionRevision && success) permissionNotice(panel, success);
    } catch {
      if (revision === permissionRevision) permissionNotice(panel, failure, true);
    } finally { setPermissionBusy(false); }
  }
  panel.open.onclick = () => run(openPermSettings, 'openSettingsFailed', 'permOpened');
  panel.reveal.onclick = () => run(revealApp, 'revealFailed');
}

// Keep the original failure and its actions available if recovery itself fails.
function recoveryButton(button, run, failure) {
  button.onclick = async () => {
    if (button.disabled || el.err.hidden || curView !== 'main') return;
    const id = current;
    button.disabled = true;
    setStatus();
    try { await run(); }
    catch {
      if (current === id && !el.err.hidden) setStatus(failure);
    } finally { button.disabled = false; }
  };
}
recoveryButton(el.fixSettings, () => openSettings({ errorId: current }), () => msg('settingsUnavailable'));
recoveryButton(el.recapture, () => invoke('capture_now'), () => msg('captureStartFailed'));
recoveryButton($('#btn-err-open-perm'), openPermSettings, () => msg('openSettingsFailed'));
recoveryButton($('#btn-err-reveal-app'), revealApp, () => msg('revealFailed'));
el.setup.onclick = async () => {
  const button = el.setup;
  if (button.getAttribute('aria-disabled') === 'true' || button.hidden) return;
  button.setAttribute('aria-disabled', 'true');
  try { await openSettings({ onboarding: true }); }
  catch { el.setupError.hidden = false; }
  finally { button.setAttribute('aria-disabled', 'false'); }
};

// ---------- 遇见本 ----------
let lexEntries = [], lexMutationRevision = 0;
function highlight(sentence, word) {
  const frag = document.createDocumentFragment();
  const r = wordRangeIn(sentence, word);
  if (!r) { frag.append(sentence); return frag; }
  const m = document.createElement('mark'); m.textContent = sentence.slice(r[0], r[1]);
  frag.append(sentence.slice(0, r[0]), m, sentence.slice(r[1]));
  return frag;
}

let lexTab = 'words';
let histSnapshot = null, histRows = [], histGeneration = 0;
let histPicking = false, histBusy = false, histPending = null;
// Only rows toggled since the last bulk choice differ from the default.
// Reset both together whenever the displayed result set changes.
let histDefaultSelected = false;
const histToggled = new Set();
let histSelectedPins = 0;
let histRange = null;
const listPageKeys = 'PageUp PageDown';
const histRangeKeys = listPageKeys + ' Shift+ArrowUp Shift+ArrowDown Shift+Home Shift+End Shift+PageUp Shift+PageDown';
const histKeys = $('#hist-keys'), listKeys = $('#list-keys');
let histAllKeys = [], histAllShortcuts = '';
const histSelect = $('#hist-select'), histDone = $('#hist-done'), histAll = $('#hist-all');
const histPin = $('#hist-pin'), histUnpin = $('#hist-unpin'), histDelete = $('#hist-delete');
const histCsv = $('#hist-csv'), histConfirm = $('#hist-confirm');
let lexFilter = 'all', lexTag = '', lexSort = 'recent', lexGrouped = false, lexGroups = [], pendingRestore = null;
let lexDue = 'all', lexDayEnd = 0, lexDayTimer = null;
// A Stats selection can outlive its last matching word. Only a new tag choice releases it.
let lexTagFromStats = false;
const LEX_PAGE_SIZE = 40;
// 同一批词条翻页或筛选后仍能继续编辑，重新加载后允许旧草稿随词条回收。
const lexDrafts = new WeakMap();
// A late confirmation must not redraw a replacement card. Keep its changes
// for the next full-entry save, scoped to this particular list snapshot.
const lexConfirmed = new WeakMap();
function confirmedChanges(entry) {
  if (!lexConfirmed.has(entry)) lexConfirmed.set(entry, {});
  return lexConfirmed.get(entry);
}

function savedFlags(entry) {
  const confirmed = lexConfirmed.get(entry);
  return {
    starred: confirmed?.starred ?? entry.starred,
    archived: confirmed?.archived ?? entry.archived,
  };
}

function sameTags(a = [], b = []) {
  return a.length === b.length && a.every((tag, i) => tag === b[i]);
}

// Carry an edit across a reload only where both the new snapshot and the
// next draft still have the original value. A batch contributes just its delta.
function rememberSavedEdit(previous, current, saved) {
  const confirmed = confirmedChanges(current);
  for (const field of ['gloss', 'note']) {
    if (current[field] === previous[field]) confirmed[field] = saved[field];
  }
  if (sameTags(current.tags, previous.tags)) confirmed.tags = saved.tags;
}

function mergeConfirmedEdit(entry, update) {
  const confirmed = lexConfirmed.get(entry);
  if (!confirmed) return;
  const base = confirmed.draftBase || entry;
  for (const field of ['gloss', 'note']) {
    if (confirmed[field] != null && update[field] === (base[field] ?? '')) update[field] = confirmed[field];
  }
  if (confirmed.tags && sameTags(update.tags, base.tags)) update.tags = confirmed.tags;
  if (confirmed.batchTags) update.tags = mergeTagChanges(update.tags, entry.tags || [], confirmed.batchTags);
}

// IPC writes address a word, but a list reload replaces its entry object.
// Share outstanding writes across reloads and keep drafts and UI replies local.
const lexSaves = new Map();
const lexTagWrites = new Map();
let lexTagWriteSequence = 0;
const lexFlags = new Map();

function pendingSave(entry) {
  const save = lexSaves.get(entry.word);
  return save?.entry === entry ? save.update : null;
}

const lexDeleting = new WeakSet();
// Each rendered entry owns one lazy editor, even when several groups show it.
const lexWordViews = new Map();
let lexResults = [], lexPage = 0, lexVisibleCount = 0;
el.lexPrev.onclick = () => renderLexPage(lexPage - 1, null, 0);
el.lexNext.onclick = () => renderLexPage(lexPage + 1, null, 0);
let histFilter = 'all';   // 历史筛选：all | pinned | dict(查词) | translate(句译)
let histClearTimer = 0;   // 「清空未固定历史」两段确认：非 0 = 已第一次点击待确认
const lexTabs = document.querySelectorAll('.seg button');
let currentEntry = null;

// Keep only the current row and its actions in the Tab sequence. Editors stay
// reachable while expanded. Never rescan the list for a single arrow press.
function selectEntry(item) {
  if (currentEntry === item) return;
  if (currentEntry) for (const control of currentEntry.stops) control.tabIndex = -1;
  currentEntry = item;
  for (const control of item.stops) control.tabIndex = 0;
}

function appendEntry(item, key, actions, list = el.lexList) {
  if (!item.stops) {
    item.setAttribute('role', 'listitem');
    item.entryKey = key;
    item.stops = [item.firstElementChild, ...actions];
    const focus = () => selectEntry(item);
    for (const control of item.stops) control.onfocus = focus;
  }
  item.entryIndex = lexVisibleCount++;
  const tabIndex = currentEntry ? -1 : 0;
  for (const control of item.stops) {
    if (control.tabIndex !== tabIndex) control.tabIndex = tabIndex;
  }
  currentEntry ??= item;
  list.append(item);
}

function clearLibraryItems() {
  currentEntry = null;
  lexVisibleCount = 0;
  lexWordViews.clear();
  el.lexList.textContent = '';
}

// After deletion choose the next item at the same position, or the new last
// item. After a reorder, follow the record itself. Leave filter focus alone.
function resetEntries(list, keyOf, move = null) {
  const old = document.activeElement?.closest?.('.lex-item');
  clearLibraryItems();
  if (!list.length) {
    if (old) el.lexSearch.focus();
    return null;
  }
  if (move !== null) return move < 0 ? list.length - 1 : move;
  if (!old) return null;
  const index = list.findIndex(entry => keyOf(entry) === old.entryKey);
  return index < 0 ? Math.min(old.entryIndex, list.length - 1) : index;
}

function wordEdgeAvailable(meta, key) {
  return !registeredHotkeys.has((meta ? 'CommandOrControl+' : 'Control+') + key);
}

// Plain Home/End stay on this page. A modified jump skips all intermediate
// pages, and preserves expanded cards when the destination is already here.
function jumpWordEdge(first) {
  if (lexGrouped) return;
  const page = first ? 0 : Math.floor((lexResults.length - 1) / LEX_PAGE_SIZE);
  if (lexPage !== page) return renderLexPage(page, null, first ? 0 : -1);
  const item = first ? el.lexList.firstElementChild : el.lexList.lastElementChild;
  if (currentEntry !== item) item.firstElementChild.focus();
}

function navigateLibrary(e, active) {
  const key = e.key;
  if (key === 'PageUp' || key === 'PageDown') {
    if (lexTab === 'history') moveHistory(e, active);
    else if (!lexGrouped && lexResults.length > 1 && currentEntry && active === currentEntry.firstElementChild &&
             window.getSelection?.()?.isCollapsed !== false) pageLibrary(e);
    return;
  }
  if (active?.dataset?.tab && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) {
    e.preventDefault();
    const tab = key === 'Home' ? lexTabs[0] : key === 'End' ? lexTabs[1]
      : active === lexTabs[0] ? lexTabs[1] : lexTabs[0];
    if (tab !== active) { tab.focus(); tab.click(); }
    return;
  }
  const end = key === 'Home' || key === 'End';
  if (!end && key !== 'ArrowUp' && key !== 'ArrowDown') return;
  // Only reuse the row for its own Tab stops. Expanded editors have other controls.
  const item = currentEntry?.stops.includes(active) ? currentEntry : active?.closest('.lex-item');
  if (end && !item) return;
  const forward = key === 'ArrowDown' || key === 'Home';
  const step = forward ? 'nextElementSibling' : 'previousElementSibling';
  const sibling = !end && (item?.[step] || item?.closest('.lex-group')?.[step]);
  let target = sibling || (forward ? el.lexList.firstElementChild : el.lexList.lastElementChild);
  // At a group boundary, move to the first or last word in the nested list.
  if (target?.classList.contains('lex-group')) {
    const rows = target.lastElementChild;
    target = forward ? rows.firstElementChild : rows.lastElementChild;
  }
  if (!target) return;
  e.preventDefault();
  if (histRange) clearHistRange();
  if (!end && item && !sibling && lexTab === 'words' && !el.lexPages.hidden) {
    const pages = Math.ceil(lexResults.length / LEX_PAGE_SIZE);
    renderLexPage((lexPage + (forward ? 1 : -1) + pages) % pages, null, forward ? 0 : -1);
    return;
  }
  target.firstElementChild.focus();
}

// 切换 遇见本/历史 页签；render=true 时顺带重取历史并重绘（⌘4 直达历史走这里）
async function setLexTab(tab, { render = false } = {}) {
  if (tab !== lexTab) {
    setLexDayTimer(0);
    resetTagSelection();
    resetLexCopy();
    clearBookTransfer();
    resetHistory();
  }
  lexTab = tab;
  lexTabs.forEach(x => {
    const selected = x.dataset.tab === tab;
    x.classList.toggle('on', selected);
    x.setAttribute('aria-selected', String(selected));
    x.tabIndex = selected ? 0 : -1;
  });
  for (const node of [$('#lex-panel'), el.lexList]) node.setAttribute('aria-labelledby', 'tab-' + tab);
  if (render) {
    if (tab === 'history' && !await loadHistory()) return;
    renderLexicon();
  }
}
lexTabs.forEach(b => (b.onclick = () => setLexTab(b.dataset.tab, { render: true })));

function selectFilter(selector, selected) {
  document.querySelectorAll(selector).forEach(button => {
    button.classList.toggle('on', button === selected);
    button.setAttribute('aria-pressed', String(button === selected));
  });
}

// 筛选胶囊 / 标签下拉 / 排序下拉
document.querySelectorAll('#lex-filters .fpill').forEach((b) => (b.onclick = () => {
  if (lexBatch && lexFilter !== b.dataset.filter) resetTagSelection(true);
  lexFilter = b.dataset.filter;
  selectFilter('#lex-filters .fpill', b);
  renderLexicon();
}));
el.lexSort.onchange = () => { lexSort = el.lexSort.value; renderLexicon(); };
el.lexTag.onchange = () => {
  if (lexBatch && lexTag !== el.lexTag.value) resetTagSelection(true);
  lexTagFromStats = false;
  lexTag = el.lexTag.value;
  renderLexicon();
};
el.lexGroup.onclick = () => {
  lexGrouped = !lexGrouped;
  renderLexicon();
};

const lexDueButtons = Object.entries({
  all: $('#lex-due-all'), overdue: $('#lex-due-overdue'), today: $('#lex-due-today'),
  tomorrow: $('#lex-due-tomorrow'), week: $('#lex-due-week'),
});
for (const [status, button] of lexDueButtons) {
  button.onclick = () => {
    if (lexBatch && lexDue !== status) resetTagSelection(true);
    lexDue = status;
    renderLexicon();
  };
}

function clearLexFilters() {
  el.lexSearch.value = '';
  lexTag = '';
  lexTagFromStats = false;
  lexDue = lexFilter = 'all';
  selectFilter('#lex-filters .fpill', document.querySelectorAll('#lex-filters .fpill')[0]);
}

const lexClearFilters = $('#lex-clear-filters');
lexClearFilters.onclick = () => {
  if (lexBatch) resetTagSelection(true);
  clearLexFilters();
  renderLexicon();
  el.lexSearch.focus();
};

function setLexDayTimer(end, schedule = end > 0) {
  clearTimeout(lexDayTimer);
  lexDayEnd = end;
  lexDayTimer = schedule ? setTimeout(refreshLexDay, Math.max(1, end - Date.now())) : null;
}

// A suspended window can miss midnight. Check the local boundary on resume
// as well, without rebuilding editors if only the date counts changed.
function refreshLexDay() {
  if (!lexDayEnd || curView !== 'lexicon' || lexTab !== 'words') return;
  const now = Date.now();
  // Re-arm against wall time if the clock moved back before the timer fired.
  if (lexDayEnd === localMidnight(now, true) * 1000) {
    if (lexDayTimer !== null) setLexDayTimer(lexDayEnd);
    return;
  }
  if (lexDue === 'all' && lexFilter !== 'due') renderLexDueFilters(lexResults, now);
  else refreshWordCards();
}
window.addEventListener('focus', refreshLexDay);

function renderLexDueFilters(entries, now) {
  const { matches, counts, hasUpcoming } = lexiconDueMatches(entries, lexDue, now);
  for (const [status, button] of lexDueButtons) {
    button.textContent = msg('lexDueCount', { label: msg(button.dataset.i18n), count: counts[status] });
    button.classList.toggle('on', status === lexDue);
    button.setAttribute('aria-pressed', String(status === lexDue));
  }
  lexClearFilters.disabled = !el.lexSearch.value && !lexTag && lexFilter === 'all' && lexDue === 'all';
  // Remember the boundary even when every word is overdue. A time zone
  // change can move the local date back without a midnight timer firing.
  const next = lexEntries.length ? localMidnight(now, true) * 1000 : 0;
  // Due now can hide future entries that will be eligible after midnight.
  const schedule = hasUpcoming || (lexFilter === 'due' && lexEntries.length > 0);
  if (lexDayEnd !== next || schedule !== (lexDayTimer !== null)) setLexDayTimer(next, schedule);
  return matches;
}

// The result set contains each entry once, even when several group cards
// reference it. A new selection also invalidates replies for the old scope.
const lexSelect = $('#lex-select'), lexAll = $('#lex-all'), lexTagInput = $('#lex-tag-input');
const lexAddTag = $('#lex-add-tag'), lexRemoveTag = $('#lex-remove-tag');
const lexCopySelected = $('#lex-copy-selected'), lexExportSelected = $('#lex-export-selected-tsv');
let lexBatch = null;

function resetTagSelection(picking = false) {
  lexBatch = picking ? { selected: new Set(), busy: false, notice: null, transfer: null } : null;
  lexCopySelected.disabled = lexExportSelected.disabled = true;
  if (!picking) lexTagInput.value = '';
  lexSelect.hidden = picking;
  $('#lex-batch').hidden = !picking;
}

function finishTagSelection() {
  resetTagSelection();
  renderLexicon({ page: lexPage });
  (lexSelect.disabled ? el.lexSearch : lexSelect).focus();
}

lexSelect.onclick = () => {
  if (lexBatch || !lexResults.length || curView !== 'lexicon' || lexTab !== 'words') return;
  resetTagSelection(true);
  renderLexicon({ page: lexPage });
  currentEntry?.firstElementChild.focus();
};
$('#lex-done').onclick = finishTagSelection;

function batchTagValue() {
  const tag = lexTagInput.value.trim().toLowerCase();
  return tag && [...tag].length <= TAG_MAX_LEN && !/[,，、;；]/.test(tag) ? tag : '';
}

function updateTagSelection({ renderFeedback = true } = {}) {
  const { selected, busy, notice, transfer } = lexBatch;
  const count = selected.size, total = lexResults.length;
  const invalid = !batchTagValue();
  const entries = [...selected];
  const saving = entries.some(e => lexSaves.has(e.word));
  const pendingTags = entries.some(e => lexTagWrites.has(e.word));
  const deleting = entries.some(e => lexDeleting.has(e));
  setActionLabel(lexAll, count && count === total ? 'histNone' : 'histAll');
  lexAll.disabled = busy || !total;
  lexTagInput.disabled = busy;
  lexTagInput.setAttribute('aria-invalid', String(invalid && !!lexTagInput.value));
  const blocked = busy || !!transfer?.pending || saving || !count;
  lexAddTag.disabled = lexRemoveTag.disabled = blocked || invalid;
  // Markdown reads the UI snapshot while Anki reads the saved book.
  lexCopySelected.disabled = blocked || pendingTags || deleting;
  lexExportSelected.disabled = lexCopySelected.disabled || bookWriting;
  let feedback = notice;
  if (busy) feedback = msg('lexTagBusy');
  else if (transfer) feedback = transfer.notice();
  else if (deleting && !notice) feedback = msg('lexDeletePending');
  else if (saving || (pendingTags && !notice)) feedback = msg('lexTagSaving');
  else if (invalid && lexTagInput.value && !notice) feedback = msg('lexTagInvalid');
  if (renderFeedback) {
    const summary = total ? msg('histCount', { count, total })
      : (lexEntries.length || lexTagFromStats) ? msg('noMatches') : '';
    sayLex(joinStatus(summary, feedback));
  }
}

function selectedLexEntries() {
  return lexResults.filter(e => lexBatch.selected.has(e));
}

function clearSelectionFeedback() {
  lexBatch.transfer = null;
  lexBatch.notice = null;
}

async function exportSelectedWords(anki) {
  const batch = lexBatch;
  if (!batch || curView !== 'lexicon' || lexTab !== 'words' ||
      (anki ? lexExportSelected : lexCopySelected).disabled) return;
  const entries = selectedLexEntries();
  if (!entries.length) return;
  const feedback = ++lexFeedbackRequest;
  // A new selection invalidates this request, even if the same words are reselected.
  const transfer = { pending: true, notice: () => msg('lexExportingSelected') };
  batch.transfer = transfer;
  batch.notice = null;
  if (anki) setBookWriting(true);
  updateTagSelection();
  let notice;
  try {
    if (anki) {
      const path = await invoke('lexicon_export_selected_tsv', {
        words: entries.map(e => e.word), options: getAnkiExportOptions(),
      });
      notice = () => msg('lexSelectedSaved', { path });
    } else {
      const text = lexiconMarkdown([{ entries }], { includeTags: true, includeDetails: false });
      await invoke('copy', { text });
      notice = () => msg('copied');
    }
  } catch (error) {
    if (!anki) notice = () => msg('copyFailed');
    else if (error === 'empty') notice = () => msg('lexSelectedEmpty');
    else notice = () => msg('lexSelectedFailed');
  } finally {
    if (anki) setBookWriting(false);
  }
  if (batch !== lexBatch || batch.transfer !== transfer) return;
  transfer.pending = false;
  transfer.notice = notice;
  updateTagSelection({ renderFeedback: feedback === lexFeedbackRequest });
}
lexCopySelected.onclick = () => exportSelectedWords(false);
lexExportSelected.onclick = () => exportSelectedWords(true);

function syncTagChoice(entry) {
  for (const card of lexWordViews.get(entry)?.cards || []) {
    card.firstElementChild.setAttribute('aria-pressed', String(lexBatch.selected.has(entry)));
  }
}

lexAll.onclick = () => {
  if (!lexBatch || lexBatch.busy) return;
  lexBatch.selected = new Set(lexBatch.selected.size === lexResults.length ? [] : lexResults);
  for (const entry of lexWordViews.keys()) syncTagChoice(entry);
  clearSelectionFeedback();
  updateTagSelection();
};
lexTagInput.oninput = () => {
  if (!lexBatch) return;
  if (!lexBatch.transfer?.pending) lexBatch.transfer = null;
  lexBatch.notice = null;
  updateTagSelection();
};

// A newer report can include earlier batches whose replies are still in
// flight. Merge the confirmed differences into drafts without replacing
// labels that the user is editing or reintroducing a locally removed label.
function mergeTagChanges(labels, previous, tags) {
  const kept = labels.filter(t => !previous.includes(t) || tags.includes(t));
  const added = tags.filter(t => !previous.includes(t) && !kept.includes(t));
  return kept.concat(added).slice(0, TAG_MAX_COUNT);
}

function applyBatchTags(entry, tags, current) {
  const previous = entry.tags || [];
  if (current && current !== entry) {
    const confirmed = confirmedChanges(current);
    confirmed.batchTags = mergeTagChanges(confirmed.batchTags || current.tags || [], previous, tags);
  }
  const draft = lexDrafts.get(entry), saving = lexSaves.get(entry.word)?.update;
  if (draft) {
    const labels = parseTagsInput(draft.tags, entry.tags || []);
    const merged = mergeTagChanges(labels, previous, tags);
    if (merged.join(', ') !== labels.join(', ')) draft.tags = merged.join(', ');
  }
  if (saving) saving.tags = mergeTagChanges(saving.tags, previous, tags);
  entry.tags = tags;
  const input = lexWordViews.get(entry)?.owner?.querySelector('.e-tags');
  if (input) input.value = draft?.tags ?? tags.join(', ');
}

async function batchTag(remove) {
  const batch = lexBatch;
  if (!batch || batch.busy || batch.transfer?.pending || !batch.selected.size) return;
  batch.transfer = null;
  const tag = batchTagValue();
  if (!tag) {
    batch.notice = msg('lexTagInvalid');
    updateTagSelection();
    return;
  }
  const entries = selectedLexEntries();
  if (!entries.length || entries.some(e => lexSaves.has(e.word))) return;
  lexMutationRevision++;
  batch.busy = true;
  updateTagSelection();
  const words = entries.map(e => e.word);
  const sequence = ++lexTagWriteSequence;
  let request, report, failure;
  try {
    request = invoke('lexicon_batch_tag', { words, tag, remove });
    for (const e of entries) {
      let writes = lexTagWrites.get(e.word);
      if (!writes) {
        let finish;
        writes = {
          pending: new Map(),
          latestApplied: 0,
          ready: new Promise(resolve => { finish = resolve; }),
          finish,
        };
        lexTagWrites.set(e.word, writes);
      }
      writes.pending.set(request, sequence);
    }
    report = await request;
  } catch (error) {
    failure = msg(error === 'lexTagInvalid' ? 'lexTagInvalid' : 'lexTagFailed');
  }
  if (!report?.tags || !Number.isInteger(report.changed)) {
    report = null;
    failure ||= msg('lexTagFailed');
  }

  // Keep feedback local to this selection. A completed write still belongs
  // to the original entries unless a reload replaced the object. Every
  // overlapping request remains tracked until its own reply is settled.
  const live = new Map(lexEntries.map(e => [e.word, e]));
  let applied = false;
  for (const e of entries) {
    const writes = lexTagWrites.get(e.word);
    const requestSequence = writes?.pending.get(request);
    if (!writes || requestSequence == null) continue;
    writes.pending.delete(request);
    const key = e.word.trim().replace(/\s+/g, ' ').toLowerCase();
    const tags = report?.tags?.[key];
    const current = live.get(e.word);
    if (report && (current || lexSaves.has(e.word)) && Array.isArray(tags) && requestSequence > writes.latestApplied) {
      writes.latestApplied = requestSequence;
      if (current === e && lexConfirmed.has(e)) {
        const confirmed = lexConfirmed.get(e);
        delete confirmed.tags;
        delete confirmed.batchTags;
      }
      if (!sameTags(tags, e.tags)) {
        applyBatchTags(e, tags, current);
        if (current === e) applied = true;
      }
    }
    if (!writes.pending.size) {
      writes.finish();
      if (lexTagWrites.get(e.word) === writes) lexTagWrites.delete(e.word);
    }
  }
  if (batch === lexBatch) {
    batch.busy = false;
    batch.notice = failure || msg(remove ? 'lexTagRemoved' : 'lexTagAdded', {
      changed: report.changed, total: words.length,
    });
  }
  if (report?.changed) refreshVisibleStats();
  if (applied && curView === 'lexicon' && lexTab === 'words') refreshWordCards();
  else if (lexBatch) updateTagSelection();
}
lexAddTag.onclick = () => batchTag(false);
lexRemoveTag.onclick = () => batchTag(true);

function lexGroupTitle(group) {
  return group.tag
    ? msg('tagGroup', { tag: group.tag, count: group.entries.length })
    : msg('untaggedGroup', { count: group.entries.length });
}

let lexCopyRequest = 0, lexFeedbackRequest = 0;
function setLexCopyLabel(key) {
  setActionLabel(el.lexCopy, key);
  el.lexCopy.classList.toggle('done', key === 'copied');
}

// Invalidate pending replies and timers even if the next result set is empty.
function resetLexCopy() {
  setLexCopyLabel('statsCopyMarkdown');
  return ++lexCopyRequest;
}

async function copyLexicon() {
  if (curView !== 'lexicon' || lexTab !== 'words' || !lexResults.length || el.lexCopy.disabled) return;
  const groups = lexGrouped
    ? lexGroups
    : [{ title: msg('book') + ' · ' + lexResults.length, entries: lexResults }];
  const text = lexiconMarkdown(groups);
  if (!text) return;
  const request = resetLexCopy();
  let key = 'copied';
  try { await invoke('copy', { text }); }
  catch { key = 'copyFailed'; }
  if (request !== lexCopyRequest) return;
  setLexCopyLabel(key);
  setTimeout(() => {
    if (request === lexCopyRequest) setLexCopyLabel('statsCopyMarkdown');
  }, 1200);
}
el.lexCopy.onclick = copyLexicon;

function rebuildTagFilter() {
  const tags = lexiconAllTags(lexEntries, { includeUntagged: true });
  // A group may disappear between the stats snapshot and the click. Show
  // zero matches for that filter instead of opening the whole wordbook.
  if (lexTagFromStats && !tags.includes(lexTag)) tags.push(lexTag);
  el.lexTag.hidden = !tags.length;
  el.lexTag.textContent = '';
  el.lexTag.append(new Option(msg('allTags'), ''));
  for (const tag of tags) el.lexTag.append(new Option(tagLabel(tag), tag));
  if (lexTag && !tags.includes(lexTag)) {
    lexTag = '';
    if (lexBatch) {
      lexBatch.selected.clear();
      lexBatch.transfer = null;
    }
  }
  el.lexTag.value = lexTag;
}

// 历史筛选胶囊
document.querySelectorAll('#hist-filters .fpill').forEach((b) => (b.onclick = () => {
  resetHistSelection();
  histFilter = b.dataset.hfilter;
  selectFilter('#hist-filters .fpill', b);
  renderHistory();
}));

// 「清空未固定历史」两段确认：第一次点变「确认清空？」，4 秒不点就恢复原样
function disarmHistClear() {
  if (histClearTimer) { clearTimeout(histClearTimer); histClearTimer = 0; }
  el.histClear.textContent = msg('clear');
  el.histClear.classList.remove('arm');
  el.histClear.setAttribute('aria-label', msg('clearTip'));
}
function resetHistSelection() {
  clearHistRange();
  histDefaultSelected = false;
  histToggled.clear();
  histSelectedPins = 0;
  clearHistConfirmation();
  disarmHistClear();
}

function resetHistory() {
  histGeneration++;
  histSnapshot = null;
  histRows = [];
  histBusy = histPicking = false;
  el.lexList.setAttribute('aria-busy', 'false');
  el.lexList.removeAttribute('aria-keyshortcuts');
  resetHistSelection();
  listKeys.textContent = msg('listKeys');
  histAll.removeAttribute('aria-keyshortcuts');
}

// A reload or a batch reply can replace content even when IDs are unchanged.
// Keep search state, counts and detached buttons local to this snapshot.
function setHistorySnapshot(snapshot) {
  histSnapshot = snapshot && {
    ...snapshot,
    search: createHistorySearch(snapshot.entries),
    pinnedCount: snapshot.entries.reduce((n, h) => n + (h.pinned ? 1 : 0), 0),
    items: new Map(),
  };
}

async function loadHistory() {
  resetHistory();
  syncHistoryKeys();
  histBusy = true;
  renderLexicon();
  const generation = histGeneration, navigation = navigationId;
  const isCurrent = () => generation === histGeneration && navigation === navigationId && lexTab === 'history';
  try {
    const snapshot = await invoke('history_list');
    if (!isCurrent()) return false;
    setHistorySnapshot(snapshot);
  } catch {
    return isCurrent();
  } finally {
    if (isCurrent()) {
      histBusy = false;
      resetLexCopy();
    }
  }
  return true;
}

function setHistPicking(enabled) {
  if (histBusy || !histSnapshot || enabled === histPicking || (enabled && !histRows.length)) return;
  resetHistSelection();
  histPicking = enabled;
  // The snapshot and filter are unchanged. Keep the active row, scroll and buttons.
  for (let item = el.lexList.firstElementChild; item; item = item.nextElementSibling) {
    setHistoryRowMode(item, histRows[item.entryIndex]);
  }
  if (!enabled) showHistoryStats();
  updateHistTools();
  if (enabled) currentEntry.firstElementChild.focus();
  else (histSelect.disabled ? el.lexSearch : histSelect).focus();
}

function syncHistoryKeys() {
  histAllKeys = [
    { modifier: 'metaKey', binding: 'CommandOrControl+A', aria: 'Meta+A', label: '⌘A' },
    { modifier: 'ctrlKey', binding: 'Control+A', aria: 'Control+A', label: 'Ctrl+A' },
  ].filter(key => !registeredHotkeys.has(key.binding));
  histAllShortcuts = histAllKeys.map(key => key.aria).join(' ');
  const keys = histAllKeys.map(key => key.label).join(' / ');
  histKeys.textContent = msg('histKeys') + (keys ? ' ' + msg('histAllKeys', { keys }) : '');
  if (histPicking) updateHistTools();
}

function histSelectedCount() {
  return histDefaultSelected ? histRows.length - histToggled.size : histToggled.size;
}

function isHistSelected(h) {
  return histDefaultSelected !== histToggled.has(h);
}

function updateHistTools() {
  const total = histRows.length;
  const locked = histBusy || !!histPending;
  const available = !locked && total > 0;
  histSelect.hidden = el.histClear.hidden = el.histExport.hidden = histPicking;
  histDone.hidden = !histPicking || !!histPending;
  $('#hist-batch').hidden = !histPicking || !!histPending;
  const hint = !available ? '' : histPicking ? histKeys.textContent : msg('listKeys') + ' ' + msg('histPageKeys');
  if (listKeys.textContent !== hint) listKeys.textContent = hint;
  histDone.disabled = histBusy;
  histSelect.disabled = histAll.disabled = !available;
  el.histClear.disabled = histPicking || locked || !histSnapshot || histSnapshot.pinnedCount === histSnapshot.entries.length;
  el.histExport.disabled = locked || !histSnapshot;
  el.lexList.setAttribute('aria-busy', String(histBusy));
  if (available) el.lexList.setAttribute('aria-keyshortcuts', histPicking ? histRangeKeys : listPageKeys);
  else el.lexList.removeAttribute('aria-keyshortcuts');
  updateHistSelection();
}

function updateHistSelection() {
  const count = histSelectedCount(), total = histRows.length;
  const all = count > 0 && count === total;
  const locked = histBusy || !!histPending;
  const label = all ? msg('histNone') : msg('histAll');
  if (histAll.textContent !== label) histAll.textContent = label;
  // The shortcut only selects. Never advertise it for the Deselect all action.
  const shortcuts = histPicking && !all && !histAll.disabled ? histAllShortcuts : '';
  if ((histAll.getAttribute('aria-keyshortcuts') || '') !== shortcuts) {
    if (shortcuts) histAll.setAttribute('aria-keyshortcuts', shortcuts);
    else histAll.removeAttribute('aria-keyshortcuts');
  }
  const disablePin = locked || count === histSelectedPins;
  const disableUnpin = locked || !histSelectedPins;
  const disableBatch = locked || !count;
  if (histPin.disabled !== disablePin) histPin.disabled = disablePin;
  if (histUnpin.disabled !== disableUnpin) histUnpin.disabled = disableUnpin;
  if (histDelete.disabled !== disableBatch) histDelete.disabled = disableBatch;
  if (histCsv.disabled !== disableBatch) histCsv.disabled = disableBatch;
  if (histPicking) {
    const status = msg('histCount', { count, total });
    if (el.lexStats.textContent !== status) sayLex(status);
  }
}

histSelect.onclick = () => setHistPicking(true);
histDone.onclick = () => setHistPicking(false);
histAll.onclick = () => setAllHistSelected(histSelectedCount() !== histRows.length);

function setHistSelected(h, select) {
  if (select === histDefaultSelected) histToggled.delete(h);
  else histToggled.add(h);
  if (h.pinned) histSelectedPins += select ? 1 : -1;
  histSnapshot.items.get(h).firstElementChild.setAttribute('aria-pressed', select ? 'true' : 'false');
}

function clearHistRange() {
  histRange = null;
}

// Row heights vary with wrapping and zoom. Read only the siblings within one
// viewport plus the first one beyond it, before scrolling or changing focus.
function pageLibrary(e) {
  const list = el.lexList, height = list.clientHeight;
  // Leave native paging available to read an expanded entry taller than the list.
  if (!height || (!histPicking && currentEntry.classList.contains('open') && currentEntry.offsetHeight > height)) return;
  e.preventDefault();
  const down = e.key === 'PageDown', direction = down ? 1 : -1;
  // Stop on the edge card first. Only the next press changes the wordbook page.
  if (lexTab === 'words' && !(down ? currentEntry.nextElementSibling : currentEntry.previousElementSibling)) {
    const button = down ? el.lexNext : el.lexPrev;
    if (!button.disabled) renderLexPage(lexPage + direction, null, down ? 0 : -1);
    return;
  }
  let target = currentEntry, distance = 0;
  const top = currentEntry.offsetTop;
  while (distance < height) {
    const next = down ? target.nextElementSibling : target.previousElementSibling;
    if (!next) break;
    const delta = (next.offsetTop - top) * direction;
    if (target !== currentEntry && delta > height) break;
    // Even a viewport shorter than one row should advance by one entry.
    target = next;
    distance = delta;
  }
  if (distance) list.scrollTop += direction * distance;
  if (e.shiftKey) extendHistSelection(currentEntry.entryIndex, target.entryIndex);
  else {
    if (histRange) clearHistRange();
    target.firstElementChild.focus();
  }
}

function moveHistory(e, active) {
  if (histBusy || histPending || !histRows.length || !currentEntry || active !== currentEntry.firstElementChild) return;
  const from = currentEntry.entryIndex, last = histRows.length - 1;
  let to;
  switch (e.key) {
    case 'ArrowUp': to = from > 0 ? from - 1 : 0; break;
    case 'ArrowDown': to = from < last ? from + 1 : last; break;
    case 'Home': to = 0; break;
    case 'End': to = last; break;
    case 'PageUp':
    case 'PageDown': break;
    default: return;
  }
  if (window.getSelection?.()?.isCollapsed === false) return;
  // Page keys need layout information only after native text selection yields.
  if (to === undefined) return pageLibrary(e);
  e.preventDefault();
  extendHistSelection(from, to);
}

function extendHistSelection(from, to) {
  if (histRange && from === to) return;
  const target = histSnapshot.items.get(histRows[to]).firstElementChild;
  if (!histRange && histSelectedCount() === histRows.length) {
    target.focus();
    return;
  }

  // Starting with no selection, every covered row belongs to this range.
  // Only a mixed selection needs a second set to remember what we added.
  const range = histRange ?? { anchor: from, added: histSelectedCount() ? new Set() : null };
  const forward = to > from, step = forward ? 1 : -1;
  let cursor = from, changed = false;
  // Retract only up to the anchor. Keep rows selected before the range began.
  while (cursor !== to && (forward ? cursor < range.anchor : cursor > range.anchor)) {
    const h = histRows[cursor];
    if (!range.added || range.added.delete(h)) {
      setHistSelected(h, false);
      changed = true;
    }
    cursor += step;
  }
  // A new range includes its anchor. Otherwise only visit newly covered rows.
  if (histRange) cursor += step;
  for (; cursor !== to + step; cursor += step) {
    const h = histRows[cursor];
    if (range.added) {
      if (isHistSelected(h)) continue;
      range.added.add(h);
    }
    setHistSelected(h, true);
    changed = true;
  }
  if (changed) updateHistSelection();
  // Blur ends a range for ordinary navigation. Carry it across this move only.
  target.focus();
  histRange = range;
}

function setAllHistSelected(select) {
  clearHistRange();
  if (!histPicking || histBusy || histPending || !histRows.length ||
      histSelectedCount() === (select ? histRows.length : 0)) return;
  // Restoring a bulk choice touches only its exceptions. Flipping it skips
  // the exceptions, which already have the requested pressed state.
  const pressed = String(select), items = histSnapshot.items;
  const change = h => {
    items.get(h).firstElementChild.setAttribute('aria-pressed', pressed);
    if (h.pinned) histSelectedPins += select ? 1 : -1;
  };
  if (select === histDefaultSelected) histToggled.forEach(change);
  else if (!histToggled.size) histRows.forEach(change);
  else histRows.forEach(h => { if (!histToggled.has(h)) change(h); });
  histDefaultSelected = select;
  histToggled.clear();
  updateHistSelection();
}

function clearHistConfirmation() {
  histPending = null;
  histConfirm.hidden = true;
}

function dismissHistAction() {
  const origin = histPending?.origin;
  clearHistConfirmation();
  updateHistTools();
  origin?.focus();
}

function confirmHistAction(action, rows, origin, prompt) {
  clearHistRange();
  histPending = { action, rows, origin };
  $('#hist-warning').textContent = prompt;
  histConfirm.hidden = false;
  updateHistTools();
  $('#hist-dismiss').focus();
}
$('#hist-dismiss').onclick = dismissHistAction;
$('#hist-apply').onclick = () => {
  if (!histPending || histBusy) return;
  const { action, rows, origin } = histPending;
  dismissHistAction();
  return runHistory(action, rows, origin, true);
};

// Resolve in display order, independent of the order of clicks. Never re-run
// the query on the native side or interpret an empty selection as "all".
function runSelected(action, origin) {
  if (!histPicking || histBusy || histPending || !histSelectedCount()) return;
  const rows = histRows.filter(isHistSelected);
  if (action === 'delete') {
    return confirmHistAction(action, rows, origin, msg('histDeletePrompt', {
      count: rows.length, pinned: histSelectedPins,
    }));
  }
  return runHistory(action, rows, origin);
}

async function runHistory(action, rows, origin, confirmed = false) {
  if (!histSnapshot || histBusy || histPending) return;
  clearHistRange();
  disarmHistClear();
  if (action === 'unpin' && !confirmed) {
    const { entries, limit } = histSnapshot;
    const excess = entries.length - limit;
    if (excess > 0) {
      const available = entries.filter(h => !h.pinned).length + rows.filter(h => h.pinned).length;
      return confirmHistAction(action, rows, origin, msg('histLimitPrompt', { count: Math.min(excess, available) }));
    }
  }
  const selection = { revision: histSnapshot.revision, ids: rows.map(h => h.id) };
  const generation = histGeneration;
  histBusy = true;
  updateHistTools();
  let notice;
  try {
    if (action === 'export') {
      const path = await invoke('history_export', { selection });
      notice = msg('exported', { path });
    } else {
      const report = await invoke('history_batch', { selection, action });
      if (generation !== histGeneration) return;
      const wasPicking = histPicking;
      setHistorySnapshot(report.snapshot);
      histBusy = histPicking = false;
      resetHistSelection();
      renderHistory();
      if (wasPicking) (histRows.length ? histSelect : el.lexSearch).focus();
      else if (origin === el.histClear) el.lexSearch.focus();
      const n = { count: report.changed };
      notice = origin === el.histClear ? msg('cleared', n)
        : action === 'pin' ? msg('histPinned', n)
        : action === 'delete' ? msg('histDeleted', n)
        : joinStatus(msg('histUnpinned', n), report.removed ? msg('histDeleted', { count: report.removed }) : null);
    }
  } catch (err) {
    if (generation !== histGeneration) return;
    notice = errorText(err);
    if (String(err) === 'historyStale') {
      if (!await loadHistory()) return;
      renderHistory();
      el.lexSearch.focus();
      if (histSnapshot) sayLex(notice);
    }
  } finally {
    if (generation === histGeneration) {
      histBusy = false;
      updateHistTools();
      if (notice) sayLex(notice);
      if (origin.disabled === false && document.activeElement === document.body && !origin.hidden) origin.focus();
    }
  }
}

histPin.onclick = () => runSelected('pin', histPin);
histUnpin.onclick = () => runSelected('unpin', histUnpin);
histDelete.onclick = () => runSelected('delete', histDelete);
histCsv.onclick = () => runSelected('export', histCsv);
el.histClear.onclick = () => {
  if (histBusy || histPicking || !histSnapshot || histPending) return;
  const unpinned = histSnapshot.entries.filter(h => !h.pinned);
  if (!unpinned.length) return;
  if (!histClearTimer) {
    const count = unpinned.length;
    el.histClear.textContent = msg('confirmClear', { count });
    el.histClear.classList.add('arm');
    el.histClear.setAttribute('aria-label', msg('confirmClearLabel', { count }));
    histClearTimer = setTimeout(disarmHistClear, 4000);
    return;
  }
  return runHistory('delete', unpinned, el.histClear);
};
el.histExport.onclick = () => {
  if (!histPicking) return runHistory('export', histRows, el.histExport);
};

function showHistoryStats() {
  const entries = histSnapshot?.entries || [];
  const pinnedN = histSnapshot?.pinnedCount;
  sayLex(!histSnapshot ? msg('historyReadFailed') : !entries.length ? msg('noHistory') : !histRows.length ? msg('noMatches')
    : joinStatus(msg('historyStats', { count: entries.length }),
      pinnedN ? msg('pinnedCount', { count: pinnedN }) : null));
}

function openHistory(h) {
  showView('main');
  restoreResult({
    text: h.source, app: h.app, tr: h.result, mode: h.mode === 'subtitle' ? 'translate' : h.mode,
  }, () => ago(h.ts));
}

function historyActions(h, onfocus) {
  const acts = elem('span', 'h-acts');
  const openBtn = elem('button', 'h-act', msg('openRecord'));
  const pinBtn = elem('button', 'h-act', h.pinned ? msg('unpin') : msg('pinEntry'));
  const delBtn = elem('button', 'h-act', msg('delete'));
  pinBtn.setAttribute('aria-label', h.pinned ? msg('unpinRecord') : msg('pinRecord'));
  delBtn.setAttribute('aria-label', msg('deleteRecord'));
  openBtn.onclick = ev => { ev.stopPropagation(); openHistory(h); };
  pinBtn.onclick = ev => {
    ev.stopPropagation();
    return runHistory(h.pinned ? 'unpin' : 'pin', [h], pinBtn);
  };
  delBtn.onclick = ev => {
    ev.stopPropagation();
    return runHistory('delete', [h], delBtn);
  };
  acts.append(openBtn, pinBtn, delBtn);
  for (const action of acts.children) action.onfocus = onfocus;
  return acts;
}

function setHistoryRowMode(item, h) {
  const toggle = item.firstElementChild;
  // Reused rows already have the right controls unless the mode changed
  // while they were hidden. Still cancel expansion and refresh selection.
  if (item.historyPicking === histPicking) {
    if (histPicking) {
      const pressed = String(isHistSelected(h));
      if (toggle.getAttribute('aria-pressed') !== pressed) toggle.setAttribute('aria-pressed', pressed);
    } else if (item.classList.contains('open')) {
      item.classList.remove('open');
      toggle.setAttribute('aria-expanded', 'false');
    }
    return;
  }
  item.historyPicking = histPicking;
  item.classList.toggle('picking', histPicking);
  item.classList.remove('open');
  if (histPicking) {
    toggle.removeAttribute('aria-expanded');
    toggle.setAttribute('aria-pressed', String(isHistSelected(h)));
    // Detached actions stay out of both the Tab order and the accessibility tree.
    item.historyActions?.remove();
    item.stops.length = 1;
  } else {
    toggle.removeAttribute('aria-pressed');
    toggle.setAttribute('aria-expanded', 'false');
    // A new search while picking may have created rows without actions.
    const acts = item.historyActions ??= historyActions(h, toggle.onfocus);
    for (const action of acts.children) {
      if (action.tabIndex !== toggle.tabIndex) action.tabIndex = toggle.tabIndex;
      item.stops.push(action);
    }
    if (item.lastElementChild.lastElementChild !== acts) item.lastElementChild.append(acts);
  }
}

function createHistoryRow(h) {
  const item = document.createElement('div');
  item.className = 'lex-item hist-item' + (h.pinned ? ' pinned' : '');
  const toggle = elem('button', 'entry-toggle');
  toggle.onblur = clearHistRange;
  toggle.append(elem('span', 'src', h.source), elem('span', 'res', h.result));
  const meta = elem('div', 'meta');
  meta.append(elem('span', 'txt'));
  item.append(toggle, meta);
  if (h.pinned) toggle.setAttribute('aria-label', joinStatus(msg('pinned'), h.source, h.result));
  item.onclick = () => {
    if (histPicking && histBusy) return;
    selectEntry(item);
    if (!histPicking) {
      toggle.setAttribute('aria-expanded', String(item.classList.toggle('open')));
      return;
    }
    const pending = histPending;
    if (pending) clearHistConfirmation();
    clearHistRange();
    setHistSelected(h, !isHistSelected(h));
    if (pending) updateHistTools();
    else updateHistSelection();
  };
  item.ondblclick = ev => { if (!histPicking && !ev?.target.closest('.h-acts')) openHistory(h); };
  return item;
}

function renderHistory() {
  if (lexTab !== 'history') return;
  el.lexPages.hidden = true;
  histRows = histSnapshot?.search({ query: el.lexSearch.value, filter: histFilter }) || [];
  el.lexEmpty.hidden = true;
  const focus = resetEntries(histRows, h => h.id);
  if (histBusy && !histSnapshot) {
    setLexCopyLabel('lexHistoryLoading');
    sayLex(msg('lexHistoryLoading'));
  } else if (!histPicking) showHistoryStats();
  updateHistTools();
  const now = Date.now() / 1000;
  for (const h of histRows) {
    let item = histSnapshot.items.get(h);
    if (!item) {
      item = createHistoryRow(h);
      histSnapshot.items.set(h, item);
    }
    // Hidden rows can return after a mode switch. Refresh age, Tab stops and
    // selection state while keeping the controls and their handlers.
    // ago() changes at whole minutes of elapsed time, even across hour/day
    // boundaries. Check the record's local offset for calendar dates too.
    const minute = Math.floor((now - h.ts) / 60);
    const offset = minute >= 30 * 1440 ? new Date(h.ts * 1000).getTimezoneOffset() : 0;
    if (item.ageMinute !== minute || item.ageOffset !== offset || item.ageLocale !== i18n.locale) {
      const meta = item.lastElementChild.firstElementChild;
      const label = joinStatus(h.pinned ? msg('pinned') : null, modeLabel(h.mode), h.app, ago(h.ts, now));
      if (meta.textContent !== label) meta.textContent = label;
      item.ageMinute = minute;
      item.ageOffset = offset;
      item.ageLocale = i18n.locale;
    }
    appendEntry(item, h.id, []);
    setHistoryRowMode(item, h);
  }
  if (focus !== null) el.lexList.children[focus].firstElementChild.focus();
}

function showWordFailure(entry, message) {
  if (curView !== 'lexicon' || lexTab !== 'words') return;
  if (!lexBatch) {
    if (lexWordViews.has(entry)) sayLex(message);
    return;
  }
  // A visible card may be outside the selection. The current transfer owns
  // its status through completion, including the saved path or failure.
  if (!lexBatch.selected.has(entry) || lexBatch.transfer || lexBatch.busy) return;
  lexBatch.notice = message;
  updateTagSelection();
}

async function deleteEntry(entry) {
  if (lexDeleting.has(entry) || !lexEntries.includes(entry)) return;
  const active = document.activeElement;
  lexMutationRevision++;
  lexDeleting.add(entry);
  let failure;
  try {
    await invoke('lexicon_delete', { word: entry.word });
  } catch {
    failure = msg('lexDeleteFailed');
  } finally {
    lexDeleting.delete(entry);
  }
  if (failure) return showWordFailure(entry, failure);
  if (pendingSave(entry)) lexSaves.delete(entry.word);
  refreshVisibleStats();
  // A reload may already have replaced this word with a different entry.
  if (!lexEntries.includes(entry)) return;
  known.delete(entry.word);
  knownChanged();
  lexEntries = lexEntries.filter(x => x !== entry);
  if (curView !== 'lexicon' || lexTab !== 'words') return;
  refreshWordCards();
  if (!lexResults.length && document.activeElement === active) el.lexSearch.focus();
}

// A reply can arrive while another editor is active. Reattach open editors to
// their original group when possible, keeping the actual inputs and selection.
function refreshWordCards(saved) {
  const active = document.activeElement;
  const scroll = el.lexList.scrollTop;
  const open = [];
  let reopenItem = null;
  for (const [entry, view] of lexWordViews) {
    if (!view.owner?.classList.contains('open')) continue;
    if (entry === saved && !lexDrafts.has(entry)) reopenItem = view.owner;
    else open.push([entry, view.owner.groupTag, view.editor]);
  }
  renderLexicon({ page: lexPage, reopenItem });
  for (const [entry, tag, editor] of open) {
    const cards = lexWordViews.get(entry)?.cards;
    if (!cards) continue;
    const item = cards.find(card => card.groupTag === tag) || cards[0];
    item.toggleDetails(editor);
    if (item.contains(active)) {
      selectEntry(item);
      active.focus({ preventScroll: true });
      el.lexList.scrollTop = scroll;
    }
  }
}

function renderLexicon({ page = 0, reopenItem = null } = {}) {
  resetLexCopy();
  if (lexTab === 'history') {
    lexResults = [];
    lexGroups = [];
    el.lexCopy.disabled = true;
    el.lexBar.hidden = true;
    el.lexData.hidden = true;
    el.restoreBar.hidden = true;
    el.histBar.hidden = false;
    return renderHistory();
  }
  el.lexBar.hidden = false;
  el.lexData.hidden = false;
  el.histBar.hidden = true;
  disarmHistClear();
  rebuildTagFilter();
  const now = Date.now();
  const filtered = lexiconFilterEntries(lexEntries, {
    query: el.lexSearch.value, filter: lexFilter, tag: lexTag, now: now / 1000,
  });
  lexResults = lexiconSortEntries(renderLexDueFilters(filtered, now), lexSort);
  lexSelect.disabled = !lexResults.length;
  if (lexBatch && lexBatch.selected.size) {
    const remaining = selectedLexEntries();
    if (remaining.length !== lexBatch.selected.size) lexBatch.transfer = null;
    lexBatch.selected = new Set(remaining);
  }
  setActionLabel(el.lexGroup, lexGrouped ? 'flatList' : 'groupByTag');
  el.lexGroup.setAttribute('aria-pressed', String(lexGrouped));
  el.lexSort.disabled = lexGrouped;
  const reopen = reopenItem?.dataset.word;
  if (reopen && !lexGrouped) {
    const index = lexResults.findIndex(e => e.word === reopen);
    if (index >= 0) page = Math.floor(index / LEX_PAGE_SIZE);
  }
  syncWordKeys();
  renderWordStats();
  el.lexEmpty.hidden = lexEntries.length > 0 || lexTagFromStats;
  el.lexCopy.disabled = !lexResults.length;
  if (lexGrouped) renderLexGroups(reopenItem);
  else renderLexPage(page, reopen);
}

function syncWordKeys() {
  let hint = msg(lexBatch ? 'lexTagKeys' : 'listKeys');
  if (lexResults.length > 1 && !lexGrouped) {
    hint += ' ' + msg('wordPageKeys');
    let shortcuts = listPageKeys;
    if (lexResults.length > LEX_PAGE_SIZE) {
      hint += ' ' + msg('wordPageEdge');
      for (const key of ['Home', 'End']) {
        const labels = [];
        if (wordEdgeAvailable(true, key)) {
          labels.push('⌘' + key);
          shortcuts += ' Meta+' + key;
        }
        if (wordEdgeAvailable(false, key)) {
          labels.push('Ctrl+' + key);
          shortcuts += ' Control+' + key;
        }
        if (labels.length) hint += ' ' + msg(key === 'Home' ? 'wordFirstKey' : 'wordLastKey', { keys: labels.join(' / ') });
      }
    }
    el.lexList.setAttribute('aria-keyshortcuts', shortcuts);
  } else el.lexList.removeAttribute('aria-keyshortcuts');
  if (listKeys.textContent !== hint) listKeys.textContent = hint;
}

function renderWordStats() {
  if (lexBatch) return updateTagSelection();
  const total = lexEntries.length;
  const weekAgo = Date.now() / 1000 - 7 * 86400;
  let friends = 0, starred = 0, archived = 0, week = 0;
  for (const e of lexEntries) {
    if (e.encounters >= 3) friends++;
    if (e.starred) starred++;
    if (e.archived) archived++;
    if (e.last_seen >= weekAgo) week++;
  }
  el.lexStats.textContent = '';
  if ((total || lexTagFromStats) && !lexResults.length) {
    el.lexStats.textContent = msg('noMatches');
  } else if (total) {
    el.lexStats.textContent = joinStatus(
      msg('bookStats', { total, week, friends }),
      starred ? msg('starredCount', { count: starred }) : null,
      archived ? msg('archivedCount', { count: archived }) : null,
    );
  }
}

// 先在完整词表上筛选和排序，翻页只为当前范围建卡片。
function renderLexPage(page, reopen = null, move = null) {
  const total = lexResults.length;
  lexPage = Math.max(0, Math.min(page, Math.ceil(total / LEX_PAGE_SIZE) - 1));
  const start = lexPage * LEX_PAGE_SIZE;
  const end = Math.min(start + LEX_PAGE_SIZE, total);
  el.lexPages.hidden = total <= LEX_PAGE_SIZE;
  el.lexPrev.disabled = start === 0;
  el.lexNext.disabled = end === total;
  el.lexRange.textContent = el.lexPages.hidden ? '' : msg('wordRange', { first: start + 1, last: end, total });
  const visible = lexResults.slice(start, end);
  const focus = resetEntries(visible, e => e.word, move);
  el.lexList.scrollTop = 0;
  for (const e of visible) appendWordCard(e, e.word === reopen);
  if (focus !== null) el.lexList.children[focus].firstElementChild.focus();
  if (reopen) el.lexList.querySelector('.open')?.scrollIntoView({ block: 'nearest' });
}

function renderLexGroups(reopenItem) {
  const old = reopenItem || document.activeElement?.closest?.('.lex-item');
  const oldWord = old?.dataset.word;
  const oldTag = old?.groupTag;
  lexGroups = groupLexiconByTag(lexResults).map(group => ({
    ...group,
    title: lexGroupTitle(group),
  }));
  el.lexPages.hidden = true;
  el.lexRange.textContent = '';
  clearLibraryItems();
  el.lexList.scrollTop = 0;
  let focusItem = null, fallback = null;
  for (const [index, group] of lexGroups.entries()) {
    const section = elem('div', 'lex-group');
    section.setAttribute('role', 'listitem');
    const heading = elem('h3', 'lex-group-title', group.title);
    heading.id = 'lex-group-title-' + index;
    const rows = elem('div');
    rows.setAttribute('role', 'list');
    rows.setAttribute('aria-labelledby', heading.id);
    section.append(heading, rows);
    el.lexList.append(section);
    for (const entry of group.entries) {
      // Keep the edited occurrence, or the first visible one if its tag was removed.
      const match = !focusItem && entry.word === oldWord &&
        (group.tag === oldTag || !entry.tags?.includes(oldTag));
      const item = appendWordCard(entry, match && !!reopenItem, rows);
      item.groupTag = group.tag;
      if (match) focusItem = item;
      if (old && item.entryIndex <= old.entryIndex) fallback = item;
    }
  }
  if (old) ((focusItem || fallback)?.firstElementChild || el.lexSearch).focus();
}

function appendWordCard(e, expanded, list) {
  const item = elem('div', 'lex-item' + (e.archived ? ' archived' : ''));
  if (!lexWordViews.has(e)) lexWordViews.set(e, { cards: [] });
  const view = lexWordViews.get(e);
  view.cards.push(item);
  item.dataset.word = e.word;
  const row = elem('button', 'entry-toggle row1');
  row.setAttribute('aria-expanded', 'false');
  const star = elem('span', 'star' + (e.starred ? ' on' : ''), e.starred ? '★' : '');
  const count = elem('span', 'count', msg('seen', { count: e.encounters, when: ago(e.last_seen) }));
  if (e.encounters >= 3) count.classList.add('hot');
  const st = document.createElement('span');
  st.className = 'stage';
  st.title = e.stage >= 8 ? msg('mastered') : msg('stage', { stage: e.stage });
  for (let i = 0; i < 8; i++) { const d = document.createElement('i'); if (i < e.stage) d.className = 'on'; st.append(d); }
  row.append(star, elem('span', 'word', e.word), st, elem('span', 'gloss', e.gloss), count);
  const tagrow = elem('div', 'tagrow');
  const actions = [];
  for (const t of normalizeTags(e.tags)) {
    if (lexBatch) {
      tagrow.append(elem('span', 'tagchip', '#' + t));
      continue;
    }
    const chip = document.createElement('button');
    chip.className = 'tagchip';
    chip.textContent = `#${t}`;
    chip.title = msg('filterBy');
    chip.setAttribute('aria-label', msg('filterBy') + ' #' + t);
    chip.onclick = (ev) => { ev.stopPropagation(); lexTagFromStats = false; lexTag = t; renderLexicon(); };
    tagrow.append(chip);
    actions.push(chip);
  }
  if (e.archived) tagrow.append(elem('span', 'tagchip arch', msg('archived')));
  const ctx = elem('div', 'ctx');
  const last = e.sightings.at(-1);
  if (last) {
    ctx.append(highlight(last.sentence, e.word));
    if (last.app) ctx.append(`  — ${last.app}`);
  }
  if (lexBatch) {
    item.classList.add('picking');
    row.removeAttribute('aria-expanded');
    row.setAttribute('aria-pressed', String(lexBatch.selected.has(e)));
    item.append(row, tagrow, ctx);
    appendEntry(item, e.word, [], list);
    item.onclick = () => {
      if (!lexBatch || lexBatch.busy || !lexWordViews.get(e)?.cards.includes(item)) return;
      selectEntry(item);
      if (!lexBatch.selected.delete(e)) lexBatch.selected.add(e);
      clearSelectionFeedback();
      syncTagChoice(e);
      updateTagSelection();
    };
    return item;
  }
  const del = elem('button', 'del', '✕');
  del.title = msg('remove');
  del.setAttribute('aria-label', msg('removeWord', { word: e.word }));
  del.onclick = () => deleteEntry(e);
  item.append(row, tagrow, ctx, del);
  appendEntry(item, e.word, [...actions, del], list);

  // Move the same editor and examples between occurrences, preserving the draft.
  item.toggleDetails = (editor) => {
    if (view.owner !== item) {
      if (view.owner) {
        view.owner.classList.remove('open');
        view.owner.firstElementChild.setAttribute('aria-expanded', 'false');
        for (const node of view.editor.nodes) node.remove();
      } else view.editor = editor || createWordDetails(e);
      view.owner = item;
      item.append(...view.editor.nodes);
    }
    item.classList.toggle('open');
    row.setAttribute('aria-expanded', String(item.classList.contains('open')));
  };
  item.onclick = (ev) => {
    if (ev.target.closest('.del, .edit')) return;
    selectEntry(item);
    if (ev.detail === 0 || !window.getSelection()?.toString()) item.toggleDetails();
  };
  if (expanded) item.toggleDetails();
  return item;
}

function createWordDetails(e) {
  const sg = elem('div', 'sightings');
  e.sightings.slice().reverse().forEach((s) => {
    const d = document.createElement('div');
    d.append('“', highlight(s.sentence, e.word), `”  ${s.app ? s.app + ' · ' : ''}${ago(s.ts)}`);
    sg.append(d);
  });
  const edit = elem('div', 'edit');
  const glossLabel = document.createElement('label');
  const eGloss = elem('input', 'e-gloss');
  eGloss.maxLength = 60; eGloss.spellcheck = false;
  glossLabel.append(msg('gloss'), eGloss);
  const noteLabel = document.createElement('label');
  const eNote = document.createElement('textarea');
  eNote.className = 'e-note'; eNote.rows = 2; eNote.maxLength = 500; eNote.placeholder = msg('noteHint');
  noteLabel.append(msg('note'), eNote);
  const tagsLabel = document.createElement('label');
  const eTags = elem('input', 'e-tags');
  eTags.placeholder = msg('tagsHint'); eTags.spellcheck = false;
  tagsLabel.append(msg('tags'), eTags);
  const actions = elem('div', 'edit-actions');
  const story = elem('button', 'e-story ghost', msg('storyOpen'));
  story.setAttribute('aria-controls', 'view-stories');
  story.onclick = () => rootStories.open(e);
  actions.append(
    story,
    elem('button', 'e-star ghost', msg('star')),
    elem('button', 'e-arch ghost', msg('archive')),
    elem('button', 'e-del ghost', msg('delete')),
    elem('span', 'spacer'),
    elem('button', 'e-save ghost primary', msg('save')),
  );
  edit.append(glossLabel, noteLabel, tagsLabel, actions);
  const draft = lexDrafts.get(e);
  eGloss.value = draft?.gloss ?? e.gloss;
  eNote.value = draft?.note ?? e.note ?? '';
  eTags.value = draft?.tags ?? (e.tags || []).join(', ');
  eGloss.oninput = eNote.oninput = eTags.oninput = () => {
    lexDrafts.set(e, { gloss: eGloss.value, note: eNote.value, tags: eTags.value });
  };
  const starBtn = edit.querySelector('.e-star');
  const archBtn = edit.querySelector('.e-arch');
  const syncFlags = () => {
    starBtn.textContent = e.starred ? msg('unstar') : msg('star');
    archBtn.textContent = e.archived ? msg('unarchive') : msg('archive');
    archBtn.classList.toggle('warn', !e.archived);
  };
  syncFlags();
  const toggleFlag = async (command, field) => {
    // The two fields are independent, even across editor moves and redraws.
    if (!lexFlags.has(e.word)) {
      const pending = new Map();
      pending.ready = new Promise(resolve => { pending.finish = resolve; });
      lexFlags.set(e.word, pending);
    }
    const pending = lexFlags.get(e.word);
    lexMutationRevision++;
    const request = invoke(command, { word: e.word });
    pending.set(field, request);
    try {
      const update = await request;
      if (field === 'archived') refreshVisibleStats();
      else lexMutationRevision++; // A star affects lists but not the counters in Stats.
      if (pending.get(field) !== request) return;
      // Confirm only the field being toggled for the waiting save. Its owner
      // may differ from both the original card and the current list entry.
      const current = lexEntries.find(entry => entry.word === e.word);
      const save = lexSaves.get(e.word);
      if (save && save.entry !== current) confirmedChanges(save.entry)[field] = update[field];
      if (current !== e) {
        if (current) confirmedChanges(current)[field] = update[field];
        return;
      }
      if (lexConfirmed.has(e)) delete lexConfirmed.get(e)[field];
      e[field] = update[field];
      if (curView !== 'lexicon' || lexTab !== 'words') return;
      // The filter can change while the toggle is pending. The entry may
      // now enter the results as well as leave them.
      if ((field === 'starred' && lexFilter === 'starred') ||
          (field === 'archived' && (lexDue !== 'all' || lexFilter === 'archived' || lexFilter === 'due'))) {
        refreshWordCards();
        return;
      }
      if (!lexResults.includes(e)) return;
      if (field === 'archived') renderLexDueFilters(lexResults, Date.now());
      resetLexCopy();
      const view = lexWordViews.get(e);
      view?.editor?.syncFlags();
      for (const item of view?.cards || []) {
        const star = item.querySelector('.star');
        star.textContent = e.starred ? '★' : '';
        star.classList.toggle('on', !!e.starred);
        item.classList.toggle('archived', !!e.archived);
        const chip = item.querySelector('.arch');
        if (!e.archived) chip?.remove();
        else if (!chip) item.querySelector('.tagrow').append(elem('span', 'tagchip arch', msg('archived')));
      }
      renderWordStats();
    } catch (err) {
      if (pending.get(field) === request) showWordFailure(e, errorText(err));
    } finally {
      if (pending.get(field) === request) {
        pending.delete(field);
        if (!pending.size) {
          lexFlags.delete(e.word);
          pending.finish();
        }
      }
    }
  };
  starBtn.onclick = () => toggleFlag('lexicon_toggle_star', 'starred');
  archBtn.onclick = () => toggleFlag('lexicon_toggle_archive', 'archived');
  edit.querySelector('.e-del').onclick = () => deleteEntry(e);
  edit.querySelector('.e-save').onclick = async () => {
    const saving = lexDrafts.get(e);
    const draftBase = {
      gloss: eGloss.value,
      note: eNote.value,
      tags: parseTagsInput(eTags.value, e.tags || []),
    };
    const update = { word: e.word, ...draftBase };
    mergeConfirmedEdit(e, update);
    lexSaves.set(e.word, { entry: e, update });
    lexMutationRevision++;
    try {
      // Capture the draft now. Let pending tags merge into this save and
      // recheck both kinds of write before submitting the confirmed flags.
      while (lexFlags.has(e.word) || lexTagWrites.has(e.word)) {
        if (lexFlags.has(e.word)) await lexFlags.get(e.word).ready;
        else await lexTagWrites.get(e.word).ready; // batchTag records errors and settles the write
      }
      if (pendingSave(e) !== update) return;
      Object.assign(update, savedFlags(e));
      const saved = await invoke('lexicon_update', update);
      refreshVisibleStats();
      if (pendingSave(e) !== update) return;
      const current = lexEntries.find(entry => entry.word === e.word);
      if (current !== e) {
        if (current) rememberSavedEdit(e, current, saved);
        return;
      }
      // The save echoes the submitted flags. Later toggles may already have changed them.
      Object.assign(e, saved, savedFlags(e));
      if (lexDrafts.get(e) === saving) {
        lexDrafts.delete(e);
        lexConfirmed.delete(e);
      } else if (lexConfirmed.has(e)) {
        // Typing kept the old inputs alive. Compare the next edit with what
        // was in those inputs, even though the stored entry has advanced.
        lexConfirmed.set(e, { draftBase, gloss: e.gloss, note: e.note, tags: e.tags });
      }
      if (curView !== 'lexicon' || lexTab !== 'words') return;
      refreshWordCards(e);
    } catch (err) {
      if (pendingSave(e) === update) showWordFailure(e, errorText(err));
    } finally {
      if (pendingSave(e) === update) {
        lexSaves.delete(e.word);
        if (lexBatch) updateTagSelection();
      }
    }
  };
  return { nodes: [elem('div', 'def', e.definition), sg, edit], syncFlags };
}

// Reload current schedules and untouched fields while carrying local edits
// only to the same occurrence. A story opened from a row also reopens it.
function restoreLexiconDrafts(entries, origin) {
  const previous = new Map();
  for (const e of lexEntries) {
    if (e === origin || lexDrafts.has(e)) previous.set(e.word, e);
  }
  let reopenItem = null;
  for (const e of entries) {
    const old = previous.get(e.word);
    if (!old || old.added !== e.added) continue;
    if (old === origin) reopenItem = lexWordViews.get(old)?.owner;
    const draft = lexDrafts.get(old);
    if (!draft) continue;
    lexDrafts.set(e, {
      gloss: draft.gloss === old.gloss ? e.gloss : draft.gloss,
      note: draft.note === (old.note ?? '') ? e.note ?? '' : draft.note,
      tags: draft.tags === (old.tags || []).join(', ') ? (e.tags || []).join(', ') : draft.tags,
    });
  }
  return reopenItem;
}

async function openLexicon({ retryReturn = false, statsTag = null, page = null, storyOrigin = null } = {}) {
  const lesson = { causes: mistakes, race: spellingRace, parts: wordParts, stories: rootStories, families: familyExplorer, sentence: sentencePractice, collocation: collocations,
    grammar, clinic, listening, pairs, shadow, role, checkIn: checkIns, planner: reviewPlanner, reader, timed, article, achievements, writing, guess, leech, exam, vocab, confusion }[curView];
  if (lesson && !lesson.beginReturn()) return;
  const fromOverdue = curView === 'review' && rvOverdue;
  const fromDeck = curView === 'review' && rvDeck;
  if ((fromOverdue || fromDeck || rvFocus?.cause) && rvGrading) {
    // Wordbook shortcuts can arrive before the pending rating has committed.
    rvAfterGrade = () => openLexicon({ retryReturn, statsTag, page });
    return;
  }
  const navigation = ++navigationId;
  const tagJump = statsTag !== null;
  if (tagJump) {
    tagMasteryError = false;
    $('#stats-mastery-error').hidden = true;
  }
  const from = curView;
  const fromToday = from === 'review' && rvToday;
  if (fromOverdue || fromDeck) {
    // Retire the session before waiting for the list. A midnight reload
    // must not take back navigation, or leave the saved card interactive.
    clearReview({ keepScope: true });
    $('#rv-queue').hidden = $('#rv-mode').hidden = $('#rv-stats').hidden = $('#rv-bar').hidden = true;
    beginReviewRead(fromDeck ? 'reviewLoading' : 'overdueReturning');
  }
  const book = from === 'tomorrow' ? tomorrowBook : null;
  // Back and Escape can always use the previous list after a failed read.
  const useCache = book && (!book.preview || (book.returnFailed && !retryReturn));
  // Read history first so a write during that wait cannot leave us with a
  // stale word list when switching back to the Words tab.
  if (!tagJump && lexTab === 'history' && (!await loadHistory() || navigation !== navigationId)) return;
  let entries;
  while (!useCache) {
    const mutation = lexMutationRevision;
    let failure;
    try {
      entries = await invoke('lexicon_list');
    } catch (error) {
      failure = error;
    }
    if (navigation !== navigationId) return;
    if (mutation !== lexMutationRevision) {
      // Keep the requested destination, even if the invalidated read failed.
      if (from === 'stats' || lesson || fromOverdue || fromDeck) continue;
      return;
    }
    if (failure) {
      if (lesson) return lesson.returnFailed();
      if (fromOverdue) return reviewStatus('overdueReturnFailed', true);
      if (fromDeck) return reviewStatus('deckReturnFailed', true);
      if (tagJump) {
        tagMasteryError = true;
        $('#stats-mastery-error').hidden = false;
        return;
      }
      if (!book) throw failure;
      book.returnFailed = true;
      book.notice = null;
      renderTomorrowLabels();
      tomorrowRetry.focus();
      return;
    }
    break;
  }
  resetTagSelection();
  const keepDrafts = storyOrigin || from === 'families' || from === 'clinic';
  const reopenItem = keepDrafts ? restoreLexiconDrafts(entries, storyOrigin) : null;
  if (!useCache) lexEntries = entries;
  if (tagJump) {
    setLexTab('words');
    clearLexFilters();
    lexGrouped = false;
    lexTag = statsTag;
    lexTagFromStats = true;
  }
  showView('lexicon');
  renderLexicon({ page: tagJump ? 0 : page ?? 0, reopenItem });
  if (tagJump) el.lexTag.focus();
  else if (fromDeck) return reviewDecks.open(fromDeck.name);
  else if (from === 'parts') $('#lex-parts').focus();
  else if (from === 'families') $('#lex-families').focus();
  else if (from === 'stories') {
    const owner = reopenItem && el.lexList.querySelector('.open');
    if (owner) selectEntry(owner);
    (owner?.querySelector('.e-story') || $('#lex-stories')).focus();
  }
  else if (from === 'grammar') $('#lex-grammar').focus();
  else if (from === 'clinic') $('#lex-clinic').focus();
  else if (from === 'race') $('#lex-race').focus();
  else if (from === 'collocation') $('#lex-collocation').focus();
  else if (from === 'role') $('#lex-role').focus();
  else if (from === 'pairs') $('#lex-pairs').focus();
  else if (from === 'shadow') $('#lex-shadow').focus();
  else if (from === 'listening') $('#lex-listening').focus();
  else if (from === 'timed') $('#lex-timed').focus();
  else if (from === 'reader') $('#lex-reader').focus();
  else if (from === 'article') $('#lex-article').focus();
  else if (from === 'checkIn') $('#lex-check-in').focus();
  else if (from === 'achievements') $('#lex-achievements').focus();
  else if (from === 'planner') $('#lex-planner').focus();
  else if (from === 'confusion') $('#lex-confusion').focus();
  else if (from === 'vocab') $('#lex-vocab').focus();
  else if (from === 'exam') $('#lex-exam').focus();
  else if (from === 'writing') $('#lex-writing').focus();
  else if (from === 'causes') $('#lex-causes').focus();
  else if (from === 'guess') $('#lex-guess').focus();
  else if (from === 'leech') $('#lex-leech').focus();
  else if (from === 'sentence') $('#lex-sentence').focus();
  else if (from === 'report') $('#lex-report').focus();
  else if (from === 'stats') $('#lex-stats-open').focus();
  else if (from === 'tomorrow') $('#lex-tomorrow').focus();
  else if (from === 'mastered') $('#lex-mastered').focus();
  else if (from === 'wrong') focusBook.button.focus();
  else if (fromToday) $('#lex-today').focus();
  else if (from === 'review') el.lexReview.focus();
  else lexTabs[lexTab === 'history' ? 1 : 0].focus();
}
el.lexSearch.oninput = () => {
  if (lexTab === 'history') resetHistSelection();
  else if (lexBatch) resetTagSelection(true);
  renderLexicon();
};

// ---------- 明日到期（本机日历日，只读） ----------
const tomorrowSort = $('#tomorrow-sort'), tomorrowCopy = $('#tomorrow-copy');
const tomorrowRetry = $('#tomorrow-retry');
let tomorrowBook = null;

function tomorrowSummary({ date, rows }) {
  return msg('tomorrowSummary', { date, total: rows.length });
}

function renderTomorrowLabels() {
  const { preview, rows, failed, returnFailed, copying, notice } = tomorrowBook;
  tomorrowRetry.hidden = !returnFailed;
  tomorrowSort.disabled = !rows.length;
  tomorrowCopy.disabled = !rows.length || copying;
  $('#tomorrow-summary').textContent = preview ? tomorrowSummary(preview) : '';
  const status = $('#tomorrow-status');
  if (returnFailed) status.textContent = joinStatus(msg('tomorrowReturnFailed'), notice && msg(notice));
  else if (failed) status.textContent = msg('tomorrowLoadFailed');
  else if (!preview) status.textContent = msg('tomorrowLoading');
  else if (!rows.length) status.textContent = msg('tomorrowEmpty');
  else status.textContent = notice ? msg(notice) : '';
  status.classList.toggle('error', failed || returnFailed || notice === 'reviewReceiptCopyFailed');
  status.hidden = !status.textContent;
}

function renderTomorrow() {
  const book = tomorrowBook;
  const byWord = tomorrowSort.value === 'alpha';
  const rows = book.preview?.rows || [];
  book.rows = byWord ? lexiconSortEntries(rows, 'alpha') : rows;
  book.notice = null;
  $(byWord ? '#tomorrow-time' : '#tomorrow-word').removeAttribute('aria-sort');
  $(byWord ? '#tomorrow-word' : '#tomorrow-time').setAttribute('aria-sort', 'ascending');
  const body = document.createDocumentFragment();
  for (const entry of book.rows) {
    const row = elem('tr'), word = elem('td');
    word.append(elem('b', '', entry.word));
    if (entry.meaning) word.append(elem('small', 'wrong-gloss', entry.meaning));
    row.append(word, elem('td', '', entry.time));
    body.append(row);
  }
  $('#tomorrow-rows').replaceChildren(body);
  $('#tomorrow-scroll').hidden = !book.rows.length;
  $('#tomorrow-scroll').scrollTop = 0;
  renderTomorrowLabels();
}

async function openTomorrow() {
  if (curView !== 'tomorrow') tomorrowSort.value = 'due';
  const book = { failed: false, returnFailed: false, copying: false };
  tomorrowBook = book;
  showView('tomorrow');
  renderTomorrow();
  $('#tomorrow-back').focus();
  try {
    const entries = await invoke('lexicon_list');
    if (book !== tomorrowBook) return;
    book.preview = tomorrowPreview(entries, Date.now());
  } catch {
    if (book !== tomorrowBook) return;
    book.failed = true;
  }
  renderTomorrow();
  if (book.failed) $('#tomorrow-refresh').focus();
  else if (!tomorrowSort.disabled) tomorrowSort.focus();
}
$('#lex-tomorrow').onclick = $('#tomorrow-refresh').onclick = openTomorrow;
$('#tomorrow-back').onclick = () => openLexicon();
tomorrowRetry.onclick = () => openLexicon({ retryReturn: true });
tomorrowSort.onchange = renderTomorrow;
tomorrowCopy.onclick = async () => {
  const book = tomorrowBook;
  if (!book?.rows.length || book.copying) return;
  const rows = book.rows;
  book.copying = true;
  book.notice = null;
  renderTomorrowLabels();
  let notice;
  try {
    const title = msg('tomorrowTitle') + ' · ' + tomorrowSummary(book.preview);
    await invoke('copy', { text: '## ' + title + '\n\n' + tomorrowMarkdown(rows) });
    notice = 'reviewReceiptCopied';
  } catch {
    notice = 'reviewReceiptCopyFailed';
  }
  if (book !== tomorrowBook) return;
  book.copying = false;
  if (rows === book.rows) book.notice = notice;
  renderTomorrowLabels();
};

// ---------- 已掌握词毕业册（只读，不进入专注复习） ----------
const masteredSearch = $('#mastered-search'), masteredSort = $('#mastered-sort');
const masteredRows = groups => groups.flatMap(group => group.entries);
const masteredGroupsPlainText = groups => masteredPlainText(masteredRows(groups));
const masteredGroupsJson = groups => masteredJson(masteredRows(groups));
const masteredGroupsCsv = groups => masteredCsv(masteredRows(groups));
const masteredGroupsTsv = groups => masteredTsv(masteredRows(groups));
const masteredExportActions = [
  { button: $('#mastered-copy'), serialize: masteredGroupsMarkdown,
    success: 'reviewReceiptCopied', failed: 'reviewReceiptCopyFailed' },
  { button: $('#mastered-markdown-list-download'), serialize: masteredGroupsMarkdown,
    download: { command: 'export_mastered_markdown_list', field: 'markdown' },
    pending: 'masteredMarkdownListDownloading', success: 'masteredMarkdownListDownloaded', failed: 'masteredMarkdownListDownloadFailed' },
  { button: $('#mastered-plain-text-copy'), serialize: masteredGroupsPlainText,
    pending: 'masteredPlainTextCopying', success: 'masteredPlainTextCopied', failed: 'masteredPlainTextCopyFailed' },
  { button: $('#mastered-plain-text-download'), serialize: masteredGroupsPlainText,
    download: { command: 'export_mastered_plain_text', field: 'text' },
    pending: 'masteredPlainTextDownloading', success: 'masteredPlainTextDownloaded', failed: 'masteredPlainTextDownloadFailed' },
  { button: $('#mastered-markdown-table-copy'), serialize: groups => masteredMarkdownTable(masteredRows(groups)),
    pending: 'masteredMarkdownTableCopying', success: 'masteredMarkdownTableCopied', failed: 'masteredMarkdownTableCopyFailed' },
  { button: $('#mastered-markdown-table-download'), serialize: groups => masteredMarkdownTable(masteredRows(groups)),
    download: { command: 'export_mastered_markdown', field: 'markdown' },
    pending: 'masteredMarkdownTableDownloading', success: 'masteredMarkdownTableDownloaded', failed: 'masteredMarkdownTableDownloadFailed' },
  { button: $('#mastered-anki-copy'), serialize: groups => masteredAnkiTsv(masteredRows(groups)),
    pending: 'masteredAnkiCopying', success: 'masteredAnkiCopied' },
  { button: $('#mastered-json-copy'), serialize: masteredGroupsJson,
    pending: 'masteredJsonCopying', success: 'masteredJsonCopied' },
  { button: $('#mastered-json-compact-copy'), serialize: groups => masteredJson(masteredRows(groups), { compact: true }),
    pending: 'masteredJsonCompactCopying', success: 'masteredJsonCompactCopied', failed: 'masteredJsonCompactCopyFailed' },
  { button: $('#mastered-json-compact-download'), serialize: groups => masteredJson(masteredRows(groups), { compact: true }),
    download: { command: 'export_mastered_json_compact', field: 'json' },
    pending: 'masteredJsonCompactDownloading', success: 'masteredJsonCompactDownloaded', failed: 'masteredJsonCompactDownloadFailed' },
  { button: $('#mastered-json-download'), serialize: masteredGroupsJson,
    download: { command: 'export_mastered_json', field: 'json' },
    pending: 'masteredJsonDownloading', success: 'masteredJsonDownloaded', failed: 'masteredJsonDownloadFailed' },
  { button: $('#mastered-csv-copy'), serialize: masteredGroupsCsv,
    pending: 'masteredCsvCopying', success: 'masteredCsvCopied', failed: 'masteredCsvCopyFailed' },
  { button: $('#mastered-csv-rows-copy'), serialize: groups => masteredCsv(masteredRows(groups), { includeHeader: false }),
    pending: 'masteredCsvRowsCopying', success: 'masteredCsvRowsCopied', failed: 'masteredCsvRowsCopyFailed' },
  { button: $('#mastered-csv-rows-download'), serialize: groups => masteredCsv(masteredRows(groups), { includeHeader: false }),
    download: { command: 'export_mastered_csv_rows', field: 'csv' },
    pending: 'masteredCsvRowsDownloading', success: 'masteredCsvRowsDownloaded', failed: 'masteredCsvRowsDownloadFailed' },
  { button: $('#mastered-csv-download'), serialize: masteredGroupsCsv,
    download: { command: 'export_mastered_csv', field: 'csv', prefix: '\uFEFF' },
    pending: 'masteredCsvDownloading', success: 'masteredCsvDownloaded', failed: 'masteredCsvDownloadFailed' },
  { button: $('#mastered-tsv-copy'), serialize: masteredGroupsTsv,
    pending: 'masteredTsvCopying', success: 'masteredTsvCopied', failed: 'masteredTsvCopyFailed' },
  { button: $('#mastered-tsv-download'), serialize: masteredGroupsTsv,
    download: { command: 'export_mastered_tsv', field: 'tsv' },
    pending: 'masteredTsvDownloading', success: 'masteredTsvDownloaded', failed: 'masteredTsvDownloadFailed' },
];
const masteredClearFilters = $('#mastered-clear-filters');
const masteredRanges = Object.entries({
  all: $('#mastered-range-all'), week: $('#mastered-range-week'), month: $('#mastered-range-month'),
});
const masteredCompleteness = Object.entries({
  all: $('#mastered-completeness-all'), meaning: $('#mastered-completeness-meaning'),
  note: $('#mastered-completeness-note'), neither: $('#mastered-completeness-neither'),
});
const masteredLengths = Object.entries({
  all: $('#mastered-length-all'), short: $('#mastered-length-short'),
  medium: $('#mastered-length-medium'), long: $('#mastered-length-long'),
});
const masteredInitialGroup = $('#mastered-initials');
const masteredInitials = [['all', $('#mastered-initial-all')]];
for (const letter of MASTERED_INITIALS) {
  const button = elem('button', 'fpill', letter);
  button.setAttribute('aria-controls', 'mastered-table');
  button.setAttribute('aria-pressed', 'false');
  button.disabled = true;
  masteredInitialGroup.append(button);
  masteredInitials.push([letter, button]);
}
let masteredBook = null;

function renderMasteredFilter(buttons, selected, counts, total) {
  for (const [key, button] of buttons) {
    const label = button.dataset.i18n ? msg(button.dataset.i18n) : key;
    button.textContent = total == null ? label : msg('lexDueCount', { label, count: counts[key] });
    button.disabled = !total;
    button.classList.toggle('on', key === selected);
    button.setAttribute('aria-pressed', String(key === selected));
    if (buttons === masteredInitials) {
      button.tabIndex = key === selected ? 0 : -1;
      button.classList.toggle('zero', !!total && !counts[key]);
    }
  }
}

function renderMasteredLabels() {
  const { entries, range, counts, initial, initialCounts, completeness, completenessCounts, wordLength, lengthCounts,
    searchCount, rangeCount, initialCount, count, sort, failed, exporting, notice } = masteredBook;
  const total = entries?.length;
  renderMasteredFilter(masteredRanges, range, counts, total);
  renderMasteredFilter(masteredInitials, initial, initialCounts, total);
  renderMasteredFilter(masteredCompleteness, completeness, completenessCounts, total);
  renderMasteredFilter(masteredLengths, wordLength, lengthCounts, total);
  masteredSort.value = sort;
  masteredSort.disabled = !total || exporting;
  const hasFilter = range !== 'all' || initial !== 'all' || completeness !== 'all' || wordLength !== 'all';
  masteredSearch.disabled = !total;
  masteredClearFilters.disabled = !total || (!hasFilter && !masteredSearch.value);
  for (const { button } of masteredExportActions) button.disabled = !count || exporting;
  const filtered = total && (hasFilter || masteredSearch.value.trim());
  const summaryKey = sort === 'alpha' ? (filtered ? 'masteredMatchesAlpha' : 'masteredSummaryAlpha')
    : sort === 'earliest' ? (filtered ? 'masteredMatchesEarliest' : 'masteredSummaryEarliest')
      : filtered ? 'masteredMatches' : 'masteredSummary';
  $('#mastered-summary').textContent = !entries ? '' : msg(summaryKey, { count, total });
  $('#mastered-copy-empty').hidden = !entries || count > 0 || exporting;
  const status = $('#mastered-status');
  if (failed) status.textContent = msg('masteredLoadFailed');
  else if (!entries) status.textContent = msg('masteredLoading');
  else if (!total) status.textContent = msg('masteredEmpty');
  else if (!searchCount) status.textContent = msg('noMatches');
  else if (!rangeCount) status.textContent = msg('masteredRangeEmpty');
  else if (!initialCount) status.textContent = msg('masteredInitialEmpty', { letter: initial });
  else if (!lengthCounts.all) status.textContent = msg('masteredCompletenessEmpty');
  else if (!count) status.textContent = msg('masteredLengthEmpty');
  else status.textContent = notice ? msg(notice.key, { count, path: notice.path }) : '';
  status.classList.toggle('error', failed || !!notice?.error);
  status.hidden = !status.textContent;
}

function masteredGroupTitle({ date, relative }) {
  if (!date) return msg('masteredUnknownDate');
  if (relative === 'today') return msg('masteredToday', { date });
  if (relative === 'yesterday') return msg('masteredYesterday', { date });
  return date;
}

function masteredGroupsMarkdown(groups) {
  // The native writer rejects empty bullets. Check the same escaped text for
  // both actions so even a control-only word blocks the whole visible list.
  if (groups.some(({ entries }) => entries.some(({ word }) =>
    typeof word !== 'string' || !markdownText(word)))) return '';
  return groups.map(group => {
    const heading = group.hideTitle ? '' : '## ' + masteredGroupTitle(group) + '\n\n';
    return heading + masteredMarkdown(group.entries);
  }).join('\n');
}

function renderMasteredRows(groups) {
  const rows = document.createDocumentFragment();
  for (const group of groups) {
    const body = elem('tbody'), header = elem('tr');
    if (!group.hideTitle) {
      const heading = elem('th', '', masteredGroupTitle(group));
      heading.setAttribute('scope', 'rowgroup');
      heading.colSpan = 2;
      header.append(heading);
      body.append(header);
    }
    for (const entry of group.entries) {
      const row = elem('tr'), word = elem('td');
      word.append(elem('b', '', entry.word));
      word.append(elem('small', 'wrong-gloss', masteredMeaning(entry) || '—'));
      row.append(word, elem('td', '', String(entry.encounters)));
      body.append(row);
    }
    rows.append(body);
  }
  $('#mastered-table').replaceChildren($('#mastered-columns'), rows);
}

function renderMastered() {
  const book = masteredBook;
  if (!book) return;
  const now = Date.now();
  const results = searchMastered(book.entries || [], masteredSearch.value);
  const { matches, counts, initialCounts, completenessCounts, lengthCounts, rangeCount, initialCount, endMs } =
    masteredRangeMatches(results, book.range, now, book.initial, book.completeness, book.wordLength);
  const ordered = masteredSortEntries(matches, book.sort);
  book.notice = null;
  book.searchCount = results.length;
  book.rangeCount = rangeCount;
  book.initialCount = initialCount;
  book.counts = counts;
  book.initialCounts = initialCounts;
  book.completenessCounts = completenessCounts;
  book.lengthCounts = lengthCounts;
  book.count = matches.length;
  book.groups = book.sort === 'alpha'
    ? [{ date: null, relative: null, entries: ordered, hideTitle: true }]
    : groupMasteredByDay(ordered, now, book.sort);
  book.timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (book.entries?.length && book.dayEnd !== endMs) scheduleMasteredDay(book, endMs);
  renderMasteredRows(book.groups);
  $('#mastered-scroll').hidden = !book.count;
  $('#mastered-scroll').scrollTop = 0;
  renderMasteredLabels();
}

function scheduleMasteredDay(book, endMs) {
  clearTimeout(book.timer);
  book.dayEnd = endMs;
  const timer = setTimeout(() => {
    if (book !== masteredBook || book.timer !== timer) return;
    refreshMasteredDay();
    // An early timer still needs replacing if a zone change kept the same midnight.
    if (book.timer === timer) scheduleMasteredDay(book, endMs);
  }, Math.max(1, endMs - Date.now()));
  book.timer = timer;
}

// After sleep, two zones can share the next midnight but have different
// offsets at the start of the 7- or 30-day range.
function refreshMasteredDay() {
  const book = masteredBook;
  if (!book?.entries?.length) return false;
  if (book.dayEnd === localMidnight(Date.now(), true) * 1000 &&
      book.timeZone === Intl.DateTimeFormat().resolvedOptions().timeZone) return false;
  renderMastered();
  return true;
}
window.addEventListener('focus', refreshMasteredDay);

async function openMastered() {
  if (curView !== 'mastered') masteredSearch.value = '';
  clearTimeout(masteredBook?.timer);
  const book = {
    entries: null, range: masteredBook?.range ?? 'all', initial: masteredBook?.initial ?? 'all',
    completeness: masteredBook?.completeness ?? 'all',
    wordLength: masteredBook?.wordLength ?? 'all',
    sort: masteredBook?.sort ?? 'recent',
    failed: false, exporting: false,
  };
  masteredBook = book;
  showView('mastered');
  renderMastered();
  $('#mastered-back').focus();
  try {
    const entries = await invoke('lexicon_list');
    if (masteredBook !== book) return;
    book.entries = masteredEntries(entries);
  } catch {
    if (masteredBook !== book) return;
    book.failed = true;
  }
  if (!book.entries?.length) masteredSearch.value = '';
  renderMastered();
  if (book.failed) $('#mastered-refresh').focus();
  else if (!masteredSearch.disabled) masteredSearch.focus();
}
$('#lex-mastered').onclick = $('#mastered-refresh').onclick = openMastered;
$('#mastered-back').onclick = () => openLexicon();
masteredSearch.oninput = renderMastered;
masteredSort.onchange = () => {
  if (!masteredBook?.entries?.length) return;
  const sort = masteredSort.value;
  if (!MASTERED_SORTS.includes(sort)) return;
  if (masteredBook.sort === sort) {
    refreshMasteredDay();
    return;
  }
  masteredBook.sort = sort;
  renderMastered();
};
for (const [field, buttons] of Object.entries({
  range: masteredRanges, initial: masteredInitials, completeness: masteredCompleteness, wordLength: masteredLengths,
})) {
  for (const [key, button] of buttons) {
    button.onclick = () => {
      if (!masteredBook?.entries?.length) return;
      if (masteredBook[field] === key) {
        refreshMasteredDay();
        return;
      }
      masteredBook[field] = key;
      renderMastered();
    };
  }
}
// Keep the alphabet to one Tab stop, with the same navigation as the Wordbook tabs.
masteredInitialGroup.onkeydown = event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing || !masteredBook?.entries?.length) return;
  const index = masteredInitials.findIndex(([, button]) => button === event.target);
  if (index < 0) return;
  const length = masteredInitials.length;
  let next;
  switch (event.key) {
    case 'ArrowLeft': next = (index + length - 1) % length; break;
    case 'ArrowRight': next = (index + 1) % length; break;
    case 'Home': next = 0; break;
    case 'End': next = length - 1; break;
    default: return;
  }
  event.preventDefault();
  const button = masteredInitials[next][1];
  button.focus();
  button.click();
};
masteredClearFilters.onclick = () => {
  if (!masteredBook || masteredClearFilters.disabled) return;
  masteredSearch.value = '';
  masteredBook.range = masteredBook.initial = masteredBook.completeness = masteredBook.wordLength = 'all';
  renderMastered();
  masteredSearch.focus();
};
async function exportMastered(action) {
  const book = masteredBook;
  if (!book?.count || book.exporting) return;
  // A click can beat the midnight timer. Never silently export a different set of words.
  if (book.range !== 'all' && refreshMasteredDay()) {
    book.notice = { key: 'masteredRangeUpdated' };
    renderMasteredLabels();
    return;
  }
  const groups = book.groups;
  book.exporting = true;
  book.notice = action.pending ? { key: action.pending } : null;
  renderMasteredLabels();
  let notice;
  try {
    const text = action.serialize(groups);
    if (!text) throw new Error('Empty mastered export');
    let path;
    if (action.download) {
      const { command, field, prefix = '' } = action.download;
      path = await invoke(command, { [field]: prefix + text });
    } else await invoke('copy', { text });
    notice = { key: action.success, path };
  } catch {
    notice = { key: action.failed || 'copyFailed', error: true };
  }
  if (book !== masteredBook) return;
  book.exporting = false;
  if (book.range !== 'all' && refreshMasteredDay()) return;
  if (groups === book.groups) book.notice = notice;
  renderMasteredLabels();
}
for (const action of masteredExportActions) action.button.onclick = () => exportMastered(action);

// ---------- 错题本 / 顽固词 ----------
const WRONG_BOOK = {
  button: $('#lex-wrong'), title: 'wrongBook', review: 'wrongReview',
  list: 'wrong_book', round: 'wrong_round', grade: 'wrong_review_grade',
};
const STUBBORN_BOOK = {
  button: $('#lex-stubborn'), title: 'stubbornBook', review: 'stubbornBook',
  list: 'stubborn_book', round: 'stubborn_round', grade: 'stubborn_review_grade',
};
const LEECH_BOOK = {
  review: 'leechTitle', round: 'leech_round', grade: 'leech_review_grade',
};
const REPEAT_BOOK = {
  button: $('#lex-repeat'), title: 'repeatBook', review: 'repeatBook',
  list: 'repeat_book', round: 'repeat_round', grade: 'repeat_review_grade',
};
let focusBook = WRONG_BOOK, focusItems = [], focusBookRequest = 0;

function renderFocusBook() {
  const stubborn = focusBook === STUBBORN_BOOK;
  const repeat = focusBook === REPEAT_BOOK;
  setViewTitle(el.wrong, $('#wrong-title'), focusBook.title);
  const status = $('#wrong-status');
  if (!status.hidden) {
    status.textContent = status.classList.contains('error')
      ? msg(repeat ? 'repeatBookLoadFailed' : stubborn ? 'stubbornBookLoadFailed' : 'wrongBookLoadFailed')
      : msg(repeat ? 'repeatBookLoading' : stubborn ? 'stubbornBookLoading' : 'wrongBookLoading');
    return;
  }
  $('#wrong-empty').hidden = focusItems.length !== 0;
  $('#wrong-content').hidden = focusItems.length === 0;
  if (!focusItems.length) {
    $('#wrong-empty-title').textContent = msg(focusBook.title);
    $('#wrong-empty-text').textContent = msg(repeat ? 'repeatBookEmpty' : stubborn ? 'stubbornBookEmpty' : 'wrongBookEmpty');
    return;
  }
  $('#wrong-summary').textContent = msg(repeat ? 'repeatBookSummary' : stubborn ? 'stubbornBookSummary' : 'wrongBookSummary', { count: focusItems.length });
  $('#wrong-tip').textContent = msg(repeat ? 'repeatBookTip' : stubborn ? 'stubbornBookTip' : 'wrongBookTip');
  $('#wrong-dictation').hidden = focusBook !== WRONG_BOOK;
  // Cleared words keep their lapse count but no longer have a last-forgotten date.
  $('#wrong-last-forgot').hidden = stubborn;
  const rows = focusItems.map(item => {
    const row = elem('tr');
    const word = elem('td');
    word.append(elem('b', '', item.word));
    if (item.gloss) word.append(elem('small', 'wrong-gloss', item.gloss));
    if (repeat) word.append(elem('small', 'wrong-streak', msg('repeatMisses', { count: item.miss_streak })));
    if (repeat && item.dictation_drill) word.append(elem('small', 'wrong-gloss', msg('dictationFromHistory')));
    if (focusBook === WRONG_BOOK) word.append(elem('small', 'wrong-streak', msg('wrongBookStreak', { count: item.correct_streak || 0 })));
    row.append(
      word,
      elem('td', '', msg('wrongBookCount', { count: item.forgot_count })),
      elem('td', '', ['again', 'hard', 'good', 'easy'].includes(item.last_grade) ? msg(item.last_grade) : '—'),
    );
    if (!stubborn) row.append(elem('td', '', item.last_forgot ? queueTime(item.last_forgot) : '—'));
    return row;
  });
  $('#wrong-rows').replaceChildren(...rows);
}

async function openFocusBook(book) {
  if (book === LEECH_BOOK) return leech.open();
  const request = ++focusBookRequest;
  focusBook = book;
  focusItems = [];
  showView('wrong');
  $('#wrong-rows').replaceChildren();
  $('#wrong-content').hidden = $('#wrong-empty').hidden = true;
  const status = $('#wrong-status');
  status.hidden = false;
  status.classList.remove('error');
  renderFocusBook();
  $('#wrong-back').focus();
  try {
    const items = await invoke(book.list);
    if (request !== focusBookRequest || curView !== 'wrong') return;
    focusItems = items;
    status.hidden = true;
    renderFocusBook();
    (focusItems.length ? $('#wrong-start') : $('#wrong-back')).focus();
  } catch {
    if (request !== focusBookRequest || curView !== 'wrong') return;
    status.classList.add('error');
    renderFocusBook();
    $('#wrong-refresh').focus();
  }
}
for (const book of [WRONG_BOOK, STUBBORN_BOOK, REPEAT_BOOK]) book.button.onclick = () => openFocusBook(book);
$('#wrong-back').onclick = () => openLexicon();
$('#wrong-refresh').onclick = () => openFocusBook(focusBook);
$('#wrong-start').onclick = () => focusItems.length ? openReview({ focus: focusBook }) : undefined;
$('#wrong-dictation').onclick = () => {
  if (focusItems.length && focusBook === WRONG_BOOK) return openReview({ focus: WRONG_BOOK, dictation: true });
};


// 统计与复习共用输入校验、键盘和错误反馈，各自管理请求和焦点。
function bindGoalEditor(prefix, readGoal, onSave, onToggle) {
  const node = name => $('#' + prefix + '-goal-' + name);
  const panel = node('editor'), input = node('input'), error = node('error');
  const edit = node('edit'), save = node('save'), cancel = node('cancel');

  function showError(message = '', invalid = false) {
    error.hidden = !message;
    error.textContent = message;
    input.setAttribute('aria-invalid', String(invalid));
    if (message && !panel.hidden) input.focus();
  }
  function toggle(open, focus = true) {
    panel.hidden = !open;
    edit.setAttribute('aria-expanded', String(open));
    onToggle?.(open);
    showError();
    if (open) {
      input.value = String(readGoal());
      input.focus();
      input.select();
    } else if (focus) edit.focus();
  }
  function submit() {
    if (save.disabled || panel.hidden) return;
    const goal = Number(input.value);
    if (!/^\d+$/.test(input.value) || goal < Number(input.min) || goal > Number(input.max)) {
      return showError(msg('reviewGoalInvalid'), true);
    }
    if (goal === readGoal()) return toggle(false);
    showError();
    return onSave(goal);
  }
  function setBusy(busy) {
    edit.disabled = save.disabled = cancel.disabled = input.readOnly = busy;
  }
  edit.onclick = () => { if (!edit.disabled) toggle(panel.hidden); };
  cancel.onclick = () => { if (!cancel.disabled) toggle(false); };
  input.oninput = () => showError();
  save.onclick = submit;
  return { edit, save, input, get open() { return !panel.hidden; }, submit, toggle, setBusy, showError };
}

// ---------- 词汇统计 ----------
const studyPlans = window.GlanceStudyPlans({
  $, msg, elem, invoke, view: () => curView, midnight: reviewMidnight, openStats, validReviewDays,
  start: tag => openReview({ tag, start: true }),
});
let statsRequest = 0, statsRead = 0, statsDailyGoal, statsDayTimer, statsMidnight = 0;
let statsReport = null, statsCalendar = null, statsForecast = null, statsQueues = null, statsExportBusy = false;
let statsTrendDays = 7, statsTrendData = null;
const retentionPanel = window.GlanceRetention({ $, msg, elem, midnight: reviewMidnight, validReviewDays, renderStatsDays });
const calibrationPanel = window.GlanceCalibration({ $, msg, elem, invoke, midnight: reviewMidnight, validReviewDays });
const backlogPanel = window.GlanceBacklog({
  $, msg, elem, invoke, midnight: reviewMidnight, validReviewDays,
  async refresh() {
    lexMutationRevision++;
    refreshWindow();
    if (curView === 'main') studyPlans.refreshHome();
    if (curView === 'stats') return loadVocabularyStats({ keepEditor: statsGoal.open, waitForUpcoming: false });
    if (curView === 'lexicon' && lexTab === 'words') {
      const revision = lexMutationRevision;
      const entries = await invoke('lexicon_list').catch(() => null);
      if (Array.isArray(entries) && curView === 'lexicon' && lexTab === 'words' && revision === lexMutationRevision) {
        lexEntries = entries;
        renderLexicon({ page: lexPage });
      }
    }
  },
});
const dictationHistory = window.GlanceDictationHistory({
  $, msg, elem, queueTime, invoke, formatReviewDuration, openQueue: () => openFocusBook(REPEAT_BOOK),
  openTraining: () => curView === 'stats' && openReview({ training: true }),
  refresh: refreshVisibleStats,
});
let statsCalendarNotice = null, statsForecastNotice = null;
const statsGoal = bindGoalEditor('stats', () => statsDailyGoal, saveStatsGoal, () => {
  scheduleStatsDay();
  updateStatsExportButtons();
});

// Sleep can skip midnight, and a clock correction can move the UTC date back.
function isCurrentStatsDay(now = Date.now()) {
  return reviewMidnight(now) === statsMidnight;
}

// A zero count can become actionable before midnight. Defer that refresh
// during an export or a goal edit, then catch up when the lock is released.
function scheduleStatsDay() {
  clearTimeout(statsDayTimer);
  if (!statsMidnight || statsGoal.open) return;
  const read = statsRead, now = Date.now();
  const next = statsQueues?.weak.snapshot?.next_due;
  const wake = !statsExportBusy && next != null ? Math.min(statsMidnight, next * 1000) : statsMidnight;
  const timer = setTimeout(() => {
    if (timer !== statsDayTimer || read !== statsRead || curView !== 'stats' || statsGoal.open) return;
    return loadVocabularyStats({ waitForUpcoming: false });
  }, isCurrentStatsDay(now) ? Math.max(0, wake - now) : 0);
  statsDayTimer = timer;
}

async function saveStatsGoal(goal) {
  const request = statsRequest;
  statsGoal.setBusy(true);
  $('#stats-refresh').disabled = true;
  try {
    await invoke('echo_set_goal', { goal });
    achievements.refresh();
  } catch {
    if (request === statsRequest && curView === 'stats') statsGoal.showError(msg('reviewGoalFailed'));
    return;
  } finally {
    if (request === statsRequest) {
      statsGoal.setBusy(false);
      $('#stats-refresh').disabled = false;
    }
  }
  // A save can straddle midnight. Read the counts, streak and dates together again.
  if (request === statsRequest && curView === 'stats') return loadVocabularyStats({ focusGoal: true });
}

function renderStatsDays(list, days, counts, goal = null) {
  const peak = Math.max(...counts);
  const scale = goal ?? Math.max(1, peak);
  const todayIndex = goal === null ? 0 : days.length - 1;
  list.style.setProperty('--forecast-count-width', String(peak).length + 'ch');
  const dates = new Intl.DateTimeFormat(i18n.locale, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  days.forEach(({ date }, index) => {
    const count = counts[index];
    const label = dates.format(new Date(date));
    const time = elem('time', '', index === todayIndex ? msg('statsForecastToday', { date: label }) : label);
    time.setAttribute('datetime', date);
    const track = elem('span', 'forecast-track');
    track.setAttribute('aria-hidden', 'true');
    const bar = elem('span');
    bar.style.width = (Math.min(count, scale) / scale * 100) + '%';
    track.append(bar);
    const row = elem('li');
    row.append(time, track, elem('b', '', String(count)));
    if (goal !== null) {
      row.classList.toggle('reached', count >= goal);
      row.append(elem('small', '', reviewGoalStatus(count, goal)));
    }
    list.append(row);
  });
}

function validReviewDays(days, length, metric = 'reviewed') {
  if (!Array.isArray(days) || days.length !== length) return false;
  let previous;
  for (const day of days) {
    if (!Number.isSafeInteger(day?.[metric]) || day[metric] < 0 ||
        !/^\d{4}-\d{2}-\d{2}$/.test(day.date)) return false;
    const time = Date.parse(day.date);
    if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== day.date ||
        (previous !== undefined && time - previous !== 86_400_000)) return false;
    previous = time;
  }
  return true;
}

function reviewTotal(days) {
  return days.reduce((sum, day) => sum + day.reviewed, 0);
}

function reviewGoalStatus(count, goal) {
  return msg(count >= goal ? 'statsGoalMet' : 'statsGoalBelow');
}

function validReviewHistory({ review_heatmap: days, recent_reviews: week, last_7, last_30 }) {
  // A partial snapshot cannot tell us how many days met the goal last week.
  if (!validReviewDays(days, 30)) return false;
  const recent = days.slice(-week.length);
  return week.every(({ date, reviewed }, i) => date === recent[i].date && reviewed === recent[i].reviewed) &&
    Number.isSafeInteger(last_30?.reviewed) && reviewTotal(days) === last_30.reviewed &&
    reviewTotal(week) === last_7?.reviewed;
}

function reviewPeriod(label, days, goal) {
  return {
    label, start: days[0].date, end: days[days.length - 1].date,
    reviews: reviewTotal(days), met: days.filter(day => day.reviewed >= goal).length,
  };
}

// Share one validated UTC snapshot across the heatmap, weekly table and both exports.
function reviewReport({ review_heatmap: days, daily_goal: goal, current_streak: streak, best_streak: best }, week) {
  const prior = reviewPeriod(msg('statsLastWeek'), days.slice(-14, -7), goal);
  const change = { label: msg('statsWeekChange'), reviews: week.reviews - prior.reviews, met: week.met - prior.met };
  return { days, goal, streak, best, month: reviewPeriod(msg('statsMonth'), days, goal), weeks: [week, prior, change] };
}

function reviewPeriodValues({ start, reviews, met }) {
  const format = n => !start && n > 0 ? '+' + n : String(n);
  return [format(reviews), format(met)];
}

function reviewDailyRows({ days, goal }) {
  return days.map(({ date, reviewed }) => [date, String(reviewed), String(goal), reviewGoalStatus(reviewed, goal)]);
}

function reviewMarkdown(report) {
  const { month, weeks, streak, best } = report;
  const periods = [month, ...weeks].map(period =>
    [period.label, period.start || '', period.end || '', ...reviewPeriodValues(period)]);
  return [
    '# ' + msg('statsExportTitle'),
    '- ' + msg('statsGoal') + ' ' + report.goal + '\n- ' + msg('statsCurrent') + ' ' + streak +
      '\n- ' + msg('statsBest') + ' ' + best,
    markdownTable([msg('statsPeriod'), msg('statsStartDate'), msg('statsEndDate'), msg('statsReviewed'), msg('statsGoalDays')], periods),
    msg('statsWeeklyNote'),
    markdownTable([msg('statsDate'), msg('statsReviewed'), msg('statsGoal'), msg('statsGoalStatus')], reviewDailyRows(report)),
  ].join('\n\n') + '\n';
}

function reviewCsvRows(report) {
  const { month, weeks, goal, streak, best } = report;
  // One rectangular table. Streaks describe the snapshot, never an individual past day.
  const rows = [[msg('statsPeriod'), msg('statsStartDate'), msg('statsEndDate'), msg('statsReviewed'),
    msg('statsGoal'), msg('statsGoalStatus'), msg('statsGoalDays'), msg('statsCurrent'), msg('statsBest')]];
  for (const [date, count, target, status] of reviewDailyRows(report)) {
    rows.push([msg('statsDay'), date, date, count, target, status, '', '', '']);
  }
  for (const period of [month, ...weeks]) {
    rows.push([period.label, period.start || '', period.end || '', String(period.reviews),
      period.start ? String(goal) : '', '', String(period.met),
      period === month ? String(streak) : '', period === month ? String(best) : '']);
  }
  return rows;
}

// Use the forecast's UTC date labels as floating all-day dates. DTEND is exclusive.
function reviewCalendarIcs(days) {
  const stamp = new Date(Date.now()).toISOString().replace(/[-:]|\.\d{3}/g, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Glance//Review Calendar//EN'];
  for (const { date, due } of days) {
    const start = date.replaceAll('-', '');
    const end = new Date(Date.parse(date) + 86_400_000).toISOString().slice(0, 10).replaceAll('-', '');
    const title = msg(due === 1 ? 'statsCalendarOne' : 'statsCalendarMany', { count: due });
    lines.push(
      'BEGIN:VEVENT',
      'UID:glance-review-' + start + '@glance.local',
      'DTSTAMP:' + stamp,
      'DTSTART;VALUE=DATE:' + start,
      'DTEND;VALUE=DATE:' + end,
      'TRANSP:TRANSPARENT',
      'SUMMARY:' + title.replace(/[\\,;]/g, '\\$&').replace(/\r\n?|\n/g, '\\n'),
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR', '');
  return lines.join('\r\n');
}

function statsExportNotice(selector, text = '', error = false) {
  const node = $(selector);
  node.textContent = text;
  node.classList.toggle('error', error);
}

// Startup language can arrive after the forecast or even after a download.
function setCalendarNotice(getText, error = false) {
  statsCalendarNotice = getText;
  statsExportNotice('#stats-calendar-message', getText?.(), error);
}

function setForecastNotice(getText, error = false) {
  statsForecastNotice = getText;
  statsExportNotice('#stats-forecast-copy-status', getText?.(), error);
}

const statsWeakFormats = ['weak', 'weak-anki'];
const statsOverdueFormats = ['overdue', 'overdue-anki'];
const statsTomorrowFormats = ['tomorrow', 'tomorrow-anki'];
const statsQueueFormats = [...statsWeakFormats, 'today', ...statsOverdueFormats, ...statsTomorrowFormats, 'upcoming-anki'];

function statsQueueTable(format, options) {
  return {
    ...options,
    available: () => statsQueues?.[format].available,
    notice(getText, error = false) {
      if (statsQueues) statsQueues[format].notice = getText;
      statsExportNotice(`#stats-${format}-copy-status`, getText?.(), error);
    },
  };
}

function renderWeakCount() {
  const count = statsQueues?.weak.snapshot?.items.length;
  $('#stats-weak-count').textContent = count == null ? '—' : msg('statsWeakCount', { count });
}

function statsWeakTable(format, { copyQueue: copy, ...labels }) {
  return statsQueueTable(format, {
    ...labels, section: 'weak',
    empty: () => msg('statsWeakAnkiEmpty'), stale: () => msg('statsWeakAnkiStale'),
    async copyQueue(current) {
      const plan = statsQueues.weak.snapshot;
      const result = currentQueueTime(plan) ? await copy(current, plan) : 'stale';
      if (!current()) return;
      if (result === 'stale') {
        setWeakSnapshot(null, format);
      } else {
        // Only the most recent format is still on the clipboard.
        const other = format === 'weak' ? 'weak-anki' : 'weak';
        const table = statsTableCopies[other];
        if (statsQueues[other].notice !== table.hint) table.notice(table.hint);
      }
      return result;
    },
  });
}

// One invalidated ranking disables both actions and clears both old receipts.
function setWeakSnapshot(plan, sharedStatus = 'weak-anki') {
  statsQueues.weak.snapshot = plan;
  const available = !!plan?.items.length;
  for (const format of statsWeakFormats) {
    const table = statsTableCopies[format];
    statsQueues[format].available = available;
    // Both disabled controls describe the one visible empty or stale notice.
    const status = available ? format : sharedStatus;
    $(`#stats-${format}-copy`).setAttribute('aria-describedby', `stats-${status}-copy-status`);
    table.notice(available ? table.hint : null);
  }
  renderWeakCount();
}

function validWeakQueue({ weak_queue: plan, due, total }) {
  if (!validQueueForCopy(plan) || plan.items.length !== due ||
      !Number.isSafeInteger(total) || due > total ||
      (plan.next_due !== null && !Number.isSafeInteger(plan.next_due))) return false;
  const words = new Set();
  // Iterate every slot. A missing row or a control-only word would leave a blank checkbox.
  for (const item of plan.items) {
    if (!item || !/[^\s\x00-\x1f\x7f-\x9f]/.test(item.word) || words.has(item.word) ||
        item.due > plan.as_of || !Number.isSafeInteger(item.stage) || item.stage < 0 || item.stage >= 8) return false;
    words.add(item.word);
  }
  return true;
}

function renderWeakQueue(stats) {
  // The count and the full ranking come from the same stats read. Keep native
  // word order even on ties, independent of the current display language.
  const valid = validWeakQueue(stats);
  setWeakSnapshot(valid ? stats.weak_queue : null);
  // Announce the shared empty or invalid state only once.
  if (!valid || !stats.due) {
    const table = statsTableCopies['weak-anki'];
    table.notice(valid ? table.empty : table.stale, !valid);
  }
}

// Count local calendar dates, even if a clock change makes the week 167 or 169 hours.
function upcomingWindow(now = Date.now()) {
  const date = new Date(now);
  const midnight = offset => new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset).getTime() / 1000;
  return { start: midnight(1), end: midnight(8) };
}

function currentUpcomingWindow(snapshot) {
  const { start, end } = upcomingWindow();
  return snapshot?.start === start && snapshot.end === end;
}

function renderUpcomingCount() {
  const count = statsQueues?.['upcoming-anki'].snapshot?.words.length;
  $('#stats-upcoming-count').textContent = count == null ? '—' : msg('statsUpcomingCount', { count });
}

function upcomingSnapshot(items, range, total) {
  if (!Array.isArray(items) || items.length > total) return null;
  const seen = new Set();
  for (const item of items) {
    if (!Array.isArray(item) || item.length !== 2) return null;
    const [word, due] = item;
    if (typeof word !== 'string' || !word.trim() || seen.has(word) ||
        !Number.isSafeInteger(due) || due < range.start || due >= range.end) return null;
    seen.add(word);
  }
  items.sort(([a, first], [b, second]) => first - second || a.localeCompare(b));
  return { ...range, words: items.map(([word]) => word), due: items.map(([, due]) => due) };
}

async function loadUpcomingQueue(state, total, range) {
  const table = statsTableCopies['upcoming-anki'];
  const queue = state['upcoming-anki'] = { available: false };
  $('#stats-upcoming').hidden = false;
  renderUpcomingCount();
  table.notice(() => msg('statsUpcomingLoading'));
  const items = total ? await invoke('review_upcoming_queue', range).catch(() => null) : [];
  // A refresh or a local midnight can supersede this count independently.
  if (curView !== 'stats' || queue !== statsQueues?.['upcoming-anki']) return;
  queue.snapshot = currentUpcomingWindow(range) ? upcomingSnapshot(items, range, total) : null;
  if (!queue.snapshot) {
    table.notice(table.stale, true);
    return;
  }
  queue.available = queue.snapshot.words.length > 0;
  renderUpcomingCount();
  table.notice(queue.available ? table.hint : table.empty);
  updateStatsExportButtons();
}

function renderStatsQueueCopies(stats, utcMidnight) {
  const state = statsQueues = Object.fromEntries(statsQueueFormats.map(format => [format, {}]));
  function reset(format, available, today = null) {
    // After sleep a click can already have checked the new local day.
    if (today !== null && state[format].copyDay === today) return;
    const table = statsTableCopies[format];
    state[format].available = available;
    $(`#stats-${table.section || format}`).hidden = false;
    table.notice(available ? table.hint : table.empty);
  }
  renderWeakQueue(stats);
  // Today's UTC forecast includes overdue words and those not due yet.
  // With no current forecast, let echo_today decide on click.
  reset('today', stats.total > 0 && (!statsForecast?.current || statsForecast.week[0].due > 0));
  // Due now bounds the overdue queue, but neither it nor a single UTC
  // forecast bucket tells us which words are due tomorrow in local time.
  for (const format of statsOverdueFormats) reset(format, stats.total > 0 && stats.due !== 0);
  for (const format of statsTomorrowFormats) reset(format, stats.total > 0);

  // A local date change can invalidate an empty result before the next UTC
  // refresh. Reopen the action without resetting other exports or a goal draft.
  // The stats read itself may have crossed local midnight. Schedule from
  // the same local dates as the preview, not the time the read started.
  const range = upcomingWindow();
  const next = range.start * 1000;
  if (stats.total && next < utcMidnight) {
    state.timer = setTimeout(() => {
      if (state !== statsQueues || curView !== 'stats') return;
      const today = localMidnight();
      const mayHaveOverdue = !statsForecast?.current || statsForecast.week[0].due > 0;
      for (const format of statsOverdueFormats) reset(format, mayHaveOverdue, today);
      for (const format of statsTomorrowFormats) reset(format, true, today);
      loadUpcomingQueue(state, stats.total, upcomingWindow());
      updateStatsExportButtons();
    }, Math.max(0, next - Date.now()));
  }
  return loadUpcomingQueue(state, stats.total, range);
}

// The table copies are independent of the 30-day report and 14-day calendar.
const statsTableCopies = {
  weak: statsWeakTable('weak', {
    copyQueue: copyWeakMarkdown, hint: () => msg('statsWeakHint'),
    copying: () => msg('statsWeakCopying'), copied: () => msg('statsWeakCopied'),
  }),
  'weak-anki': statsWeakTable('weak-anki', {
    copyQueue: copyWeakAnki, hint: () => msg('statsWeakAnkiHint'),
    copying: () => msg('statsWeakAnkiCopying'), copied: () => msg('statsWeakAnkiCopied'),
  }),
  today: statsQueueTable('today', {
    copyQueue: copyQueueAnki, hint: () => msg('statsTodayHint'),
    empty: () => msg('statsTodayEmpty'), stale: () => msg('queueCopyStale'),
    copying: () => msg('statsTodayCopying'), copied: () => msg('statsTodayCopied'),
  }),
  overdue: statsQueueTable('overdue', {
    localDay: true, copyQueue: copyOverdueQueue, hint: () => msg('statsOverdueHint'),
    empty: () => msg('overdueReviewEmpty'), stale: () => msg('queueCopyStale'),
    copying: () => msg('statsOverdueCopying'), copied: () => msg('statsOverdueCopied'),
  }),
  'overdue-anki': statsQueueTable('overdue-anki', {
    section: 'overdue',
    localDay: true, copyQueue: copyQueueAnki, hint: () => msg('statsOverdueAnkiHint'),
    empty: () => msg('overdueReviewEmpty'), stale: () => msg('statsOverdueAnkiStale'),
    copying: () => msg('statsOverdueAnkiCopying'), copied: () => msg('statsOverdueAnkiCopied'),
  }),
  tomorrow: statsQueueTable('tomorrow', {
    localDay: true, copyQueue: copyTomorrowQueue, hint: () => msg('statsTomorrowHint'),
    empty: () => msg('tomorrowEmpty'), stale: () => msg('tomorrowLoadFailed'),
    copying: () => msg('statsTomorrowCopying'), copied: () => msg('statsTomorrowCopied'),
  }),
  'tomorrow-anki': statsQueueTable('tomorrow-anki', {
    section: 'tomorrow',
    localDay: true, copyQueue: copyTomorrowAnki, hint: () => msg('statsTomorrowAnkiHint'),
    empty: () => msg('tomorrowEmpty'), stale: () => msg('queueCopyStale'),
    copying: () => msg('statsTomorrowAnkiCopying'), copied: () => msg('statsTomorrowAnkiCopied'),
  }),
  'upcoming-anki': statsQueueTable('upcoming-anki', {
    section: 'upcoming',
    localDay: true, copyQueue: copyUpcomingAnki, hint: () => msg('statsUpcomingAnkiHint'),
    empty: () => msg('statsUpcomingEmpty'), stale: () => msg('statsUpcomingAnkiStale'),
    copying: () => msg('statsUpcomingAnkiCopying'), copied: () => msg('statsUpcomingAnkiCopied'),
  }),
  mastery: {
    available: () => masteryRows.length > 0, markdown: tagMasteryMarkdown, notice: setMasteryNotice,
    copying: () => msg('tagMasteryCopying'), copied: () => msg('tagMasteryCopied'),
  },
  forecast: {
    available: () => statsForecast?.current && statsForecast.total > 0,
    markdown: reviewForecastMarkdown, notice: setForecastNotice,
    copying: () => msg('statsForecastCopying'), copied: () => msg('statsForecastCopied'),
  },
};

function updateStatsExportButtons() {
  const disabled = !canExportReviewStats('csv');
  $('#stats-copy-markdown').disabled = $('#stats-download-csv').disabled = disabled;
  $('#stats-download-ics').disabled = !canExportReviewStats('ics');
  for (const format of statsQueueFormats) {
    $(`#stats-${format}-copy`).disabled = !canExportReviewStats(format);
  }
  $('#stats-mastery-copy').disabled = !canExportReviewStats('mastery');
  $('#stats-forecast-copy').disabled = !canExportReviewStats('forecast');
}

function canExportReviewStats(format) {
  const table = statsTableCopies[format];
  const available = table ? table.available()
    : format === 'ics' ? !!statsCalendar?.length : !!statsReport;
  return curView === 'stats' && available && !statsExportBusy && !statsGoal.open;
}

function setStatsExportBusy(busy) {
  statsExportBusy = busy;
  updateStatsExportButtons();
  if (statsQueues?.weak.snapshot?.next_due != null) scheduleStatsDay();
}

async function exportReviewStats(format) {
  if (!canExportReviewStats(format)) return;
  const upcoming = format === 'upcoming-anki';
  const expired = () => !isCurrentStatsDay() ||
    (upcoming && !currentUpcomingWindow(statsQueues[format].snapshot));
  // After sleep, a click can arrive before the scheduled midnight refresh.
  if (expired()) {
    const refresh = loadVocabularyStats({ waitForUpcoming: upcoming });
    const read = statsRead;
    // Loading clears the previous lock. Keep this click exclusive while its
    // refreshed queue is pending, without unlocking a newer read's export.
    setStatsExportBusy(true);
    try {
      await refresh;
    } finally {
      if (read === statsRead) setStatsExportBusy(false);
    }
    if (read !== statsRead || !canExportReviewStats(format) || expired()) return;
    // Weak words are selected by the displayed ranking. A new day can
    // replace that entire list before the user has seen its new count.
    if (statsWeakFormats.includes(format)) {
      statsTableCopies[format].notice(() => msg('statsWeakAnkiRefreshed'));
      return;
    }
  }
  const read = statsRead;
  const current = () => read === statsRead && curView === 'stats';
  const calendar = format === 'ics';
  const table = statsTableCopies[format];
  const queue = table?.copyQueue && statsQueues[format];
  const before = table?.localDay ? localMidnight() : null;
  const range = upcoming ? queue.snapshot : null;
  const copy = !!table || format === 'markdown';
  const setExportNotice = table ? table.notice : calendar ? setCalendarNotice
    : (getText, error) => statsExportNotice('#stats-export-message', getText(), error);
  setStatsExportBusy(true);
  setExportNotice(table ? table.copying : () => msg(calendar ? 'statsCalendarBusy' : 'statsExportBusy'));
  let notice, failed = false;
  try {
    if (queue) {
      queue.copyDay = before;
      const result = await table.copyQueue(current, before);
      if (!current()) return;
      queue.available = result === 'copied';
      failed = result === 'stale';
      notice = failed ? table.stale : result === 'empty' ? table.empty : table.copied;
    } else if (copy) {
      await invoke('copy', { text: table ? table.markdown() : reviewMarkdown(statsReport) });
      notice = table ? table.copied : () => msg('copied');
    } else {
      const path = calendar
        ? await invoke('export_review_calendar', { ics: reviewCalendarIcs(statsCalendar) })
        : await invoke('export_review_stats', { rows: reviewCsvRows(statsReport) });
      notice = () => msg('exported', { path });
    }
  } catch {
    failed = true;
    notice = () => msg(copy ? 'copyFailed' : calendar ? 'statsCalendarFailed' : 'statsExportFailed');
  }
  // A refresh, goal change or midnight rollover invalidates the old reply.
  if (!current()) return;
  // The clipboard call may have finished while the app was asleep. Refresh
  // the table without replaying the write or dismissing an open goal editor.
  if (table && (!isCurrentStatsDay() || (before !== null && before !== localMidnight()) ||
      (range && !currentUpcomingWindow(range)))) {
    return loadVocabularyStats({ keepEditor: statsGoal.open, waitForUpcoming: upcoming });
  }
  setStatsExportBusy(false);
  if (format === 'mastery' && !masteryCopyNotice) return; // The user changed the sort while copying.
  setExportNotice(notice, failed);
}
$('#stats-copy-markdown').onclick = () => exportReviewStats('markdown');
for (const format of statsQueueFormats) {
  $(`#stats-${format}-copy`).onclick = () => exportReviewStats(format);
}
$('#stats-mastery-copy').onclick = () => exportReviewStats('mastery');
$('#stats-forecast-copy').onclick = () => exportReviewStats('forecast');
$('#stats-download-csv').onclick = () => exportReviewStats('csv');
$('#stats-download-ics').onclick = () => exportReviewStats('ics');
for (const [range, button] of [[7, $('#stats-trend-7')], [30, $('#stats-trend-30')]]) {
  button.onclick = () => {
    statsTrendDays = range;
    renderStatsTrend();
  };
}

function renderWeeklyReport(weeks) {
  const dates = new Intl.DateTimeFormat(i18n.locale, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const rows = $('#stats-weekly-rows');
  for (const period of weeks) {
    const row = elem('tr');
    const heading = elem('th');
    heading.setAttribute('scope', 'row');
    heading.append(elem('span', '', period.label));
    if (period.start) {
      const start = new Date(period.start), end = new Date(period.end);
      const range = dates.formatRange?.(start, end) ?? (dates.format(start) + ' – ' + dates.format(end));
      heading.append(elem('small', '', range));
    }
    row.append(heading, ...reviewPeriodValues(period).map(value => elem('td', '', value)));
    rows.append(row);
  }
  $('#stats-weekly').hidden = false;
}

function renderReviewHeatmap({ days, goal, month }) {
  const list = $('#stats-heat-days'), detail = $('#stats-heat-detail');
  const scale = $('#stats-heat-scale');
  $('#stats-heat-total').textContent = String(month.reviews);
  $('#stats-heat-goal').textContent = month.met + '/' + days.length;

  // Use the same integer thresholds for the swatches and the day cells, even for odd goals.
  const limits = [0, 1, Math.ceil(goal / 2), goal, goal * 2];
  limits.forEach((lower, level) => {
    const next = limits[level + 1];
    const range = next === undefined ? lower + '+'
      : next === lower + 1 ? String(lower) : lower + '–' + (next - 1);
    scale.append(elem('li', 'heat-' + level, range));
  });

  // A single tab stop starts on today. Arrow keys follow chronology across rows.
  const last = days.length - 1;
  let selected = last;
  days.forEach(({ date, reviewed }, index) => {
    const today = index === last;
    const level = limits.filter(lower => reviewed >= lower).length - 1;
    const cell = elem('li', 'heat-' + level);
    const time = elem('time', '', String(Number(date.slice(-2))));
    time.setAttribute('datetime', date);
    cell.append(time);
    const label = msg('statsHeatDay', {
      date: today ? msg('statsForecastToday', { date }) : date,
      count: reviewed, goal, status: reviewGoalStatus(reviewed, goal),
    });
    cell.title = label;
    cell.setAttribute('aria-label', label);
    if (today) cell.setAttribute('aria-current', 'date');
    cell.tabIndex = today ? 0 : -1;
    cell.onmouseenter = () => { detail.textContent = label; };
    cell.onmouseleave = () => {
      detail.textContent = list.contains(document.activeElement) ? list.children[selected].title : list.lastElementChild.title;
    };
    cell.onblur = () => { detail.textContent = list.lastElementChild.title; };
    cell.onfocus = () => {
      list.children[selected].tabIndex = -1;
      selected = index;
      cell.tabIndex = 0;
      detail.textContent = label;
    };
    cell.onkeydown = event => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      let target;
      switch (event.key) {
        case 'ArrowLeft': target = index - 1; break;
        case 'ArrowRight': target = index + 1; break;
        case 'Home': target = 0; break;
        case 'End': target = last; break;
        default: return;
      }
      event.preventDefault();
      list.children[target]?.focus();
    };
    list.append(cell);
  });
  detail.textContent = list.lastElementChild.title;
  $('#stats-heatmap').hidden = false;
}

function validActivityTrend(days) {
  if (!Array.isArray(days) || days.length !== 30) return false;
  let previous;
  for (const day of days) {
    if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day.date) ||
        !Number.isSafeInteger(day.added) || day.added < 0 ||
        !Number.isSafeInteger(day.mastered) || day.mastered < 0 ||
        !Number.isSafeInteger(day.reviewed) || day.reviewed < 0) return false;
    const time = Date.parse(day.date);
    if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== day.date ||
        (previous !== undefined && time - previous !== 86_400_000)) return false;
    previous = time;
  }
  return true;
}

function renderStatsTrend(days = statsTrendData) {
  const section = $('#stats-trend'), table = $('#stats-trend-table');
  const empty = $('#stats-trend-empty'), rows = $('#stats-trend-rows');
  const selected = statsTrendDays === 30 ? 30 : 7;
  for (const [range, button] of [[7, $('#stats-trend-7')], [30, $('#stats-trend-30')]]) {
    button.classList.toggle('on', range === selected);
    button.setAttribute('aria-pressed', String(range === selected));
  }
  rows.replaceChildren();
  section.hidden = false;
  if (!validActivityTrend(days)) {
    table.hidden = true;
    empty.hidden = false;
    return;
  }
  const visible = days.slice(-selected);
  const hasData = visible.some(day => day.added || day.mastered || day.reviewed);
  empty.hidden = hasData;
  table.hidden = !hasData;
  if (!hasData) return;
  for (const day of visible) {
    const row = elem('tr');
    row.append(elem('td', '', day.date), elem('td', '', String(day.added)),
      elem('td', '', String(day.mastered)), elem('td', '', String(day.reviewed)));
    rows.append(row);
  }
}

function clearStatsGoal(keepEditor) {
  clearTimeout(statsQueues?.timer);
  statsReport = statsCalendar = statsForecast = statsQueues = null;
  statsExportBusy = false;
  for (const format of statsQueueFormats) {
    const table = statsTableCopies[format];
    $(`#stats-${table.section || format}`).hidden = true;
    table.notice(null);
  }
  $('#stats-export').hidden = $('#stats-calendar').hidden = true;
  $('#stats-forecast').hidden = true;
  $('#stats-forecast-days').replaceChildren();
  statsExportNotice('#stats-export-message');
  setCalendarNotice(null);
  setForecastNotice(null);
  updateStatsExportButtons();
  if (!keepEditor) $('#stats-daily').hidden = true;
  $('#stats-heatmap').hidden = $('#stats-best').hidden = true;
  $('#stats-trend').hidden = true;
  $('#stats-trend-rows').replaceChildren();
  $('#stats-weekly').hidden = true;
  $('#stats-weekly-rows').replaceChildren();
  $('#stats-goal-days').replaceChildren();
  const list = $('#stats-heat-days');
  for (const cell of list.children) {
    cell.onmouseenter = cell.onmouseleave = cell.onblur = cell.onfocus = cell.onkeydown = null;
  }
  list.replaceChildren();
  $('#stats-heat-scale').replaceChildren();
  $('#stats-best-streak').textContent = $('#stats-heat-detail').textContent = '';
  $('#stats-heat-total').textContent = $('#stats-heat-goal').textContent = '';
}

function renderStatsGoal(stats) {
  const { daily_goal: goal, current_streak: streak, best_streak: best, today, recent_reviews: days } = stats;
  // Older snapshots have no daily breakdown. Never turn a missing day into a missed goal.
  const done = today?.reviewed;
  if (!Number.isSafeInteger(goal) || goal < Number(statsGoal.input.min) || goal > Number(statsGoal.input.max) ||
      !Number.isSafeInteger(streak) || streak < 0 || !validReviewDays(days, 7) ||
      days[6].reviewed !== done) return;

  statsDailyGoal = goal;
  $('#stats-goal-progress').textContent = msg('reviewStats', { done, goal, streak });
  const hasBest = Number.isSafeInteger(best) && best >= streak;
  if (hasBest) {
    $('#stats-best-streak').textContent = String(best);
    $('#stats-best').hidden = false;
  }
  const status = $('#stats-goal-status');
  status.classList.toggle('reached', done >= goal);
  status.textContent = done >= goal ? msg('reviewGoalMet') : msg('reviewGoalLeft', { left: goal - done });
  const week = reviewPeriod(msg('statsThisWeek'), days, goal);
  $('#stats-goal-week').textContent = msg('statsGoalWeek', { count: week.met });
  const report = validReviewHistory(stats) ? reviewReport(stats, week) : null;
  if (report) {
    renderWeeklyReport(report.weeks);
    renderReviewHeatmap(report);
  }
  renderStatsDays($('#stats-goal-days'), days, days.map(day => day.reviewed), goal);
  $('#stats-daily').hidden = false;
  return hasBest ? report : null;
}

function reviewForecastMarkdown() {
  const rows = statsForecast.week.map(({ date, due }) => [date, due]);
  rows.push([msg('statsForecastTotal'), statsForecast.total]);
  return [
    '# ' + msg('statsForecast'),
    markdownTable([msg('statsDate'), msg('statsForecastDue')], rows),
    msg('statsForecastNote'),
  ].join('\n\n') + '\n';
}

function renderForecastDays() {
  const list = $('#stats-forecast-days');
  list.replaceChildren();
  const { week } = statsForecast;
  renderStatsDays(list, week, week.map(day => day.due));
}

function renderReviewForecast({ total, forecast }, midnight) {
  // A seven-day snapshot can still draw the chart, but cannot answer for week two.
  const complete = validReviewDays(forecast, 14, 'due') &&
    forecast.reduce((sum, day) => sum + day.due, 0) <= total;
  statsCalendar = complete ? forecast.filter(day => day.due > 0) : null;
  $('#stats-calendar').hidden = false;
  const hint = !complete ? () => msg('statsCalendarIncomplete')
    : statsCalendar.length ? () => msg('statsCalendarNote') : () => msg('statsCalendarEmpty');
  setCalendarNotice(hint, !complete);

  // 空词本用原有提示。旧版快照没有预报，不能据此推断未来七天均无到期词。
  const week = Array.isArray(forecast) ? forecast.slice(0, 7) : [];
  if (!Number.isSafeInteger(total) || total <= 0 || !validReviewDays(week, 7, 'due')) return;
  const due = week.reduce((sum, day) => sum + day.due, 0);
  if (due > total) return;
  // A refresh can itself return an old week. Check its first UTC date against the read.
  const current = reviewMidnight(Date.parse(week[0].date)) === midnight;
  statsForecast = { week, total: due, current };
  const hasDue = due > 0;
  $('#stats-forecast').hidden = false;
  $('#stats-forecast-empty').hidden = hasDue;
  $('#stats-forecast-days').hidden = $('#stats-forecast-note').hidden = !hasDue;
  if (hasDue) renderForecastDays();
  if (!current) setForecastNotice(() => msg('statsForecastStale'), true);
}

const masterySort = $('#stats-mastery-sort');
masterySort.value = 'total';
let masterySnapshot = null;
let masteryRows = [], masteryCopyNotice = null;
let tagMasteryError = false;

function setMasteryNotice(getText, error = false) {
  masteryCopyNotice = getText;
  statsExportNotice('#stats-mastery-copy-status', getText?.(), error);
}

function tagLabel(tag, markdown = false) {
  return tag === UNTAGGED ? msg('untagged') : '#' + (markdown ? markdownText(tag) : tag);
}

function tagPercent(value) {
  return value == null ? msg('tagNoReviews') : Math.round(value * 100) + '%';
}

function tagMasteryMarkdown() {
  const headers = [msg('tagMasteryTag'), msg('statsTotal'), msg('tagMasteryDue'),
    msg('mastered'), msg('tagMasteryRate'), msg('tagAccuracy')];
  return markdownTable(headers, masteryRows.map(({ tag, total, due, mastered, mastery, accuracy }) =>
    [tagLabel(tag, true), total, due, mastered, tagPercent(mastery), tagPercent(accuracy)])) + '\n';
}

function renderTagMastery({ relabel = false } = {}) {
  const list = $('#stats-mastery-list');
  masteryRows = masterySnapshot ? tagMasteryRows(masterySnapshot, masterySort.value) : [];
  $('#stats-mastery').hidden = !masteryRows.length;
  if (!relabel) {
    tagMasteryError = false;
    setMasteryNotice(null);
  } else if (masteryCopyNotice) {
    $('#stats-mastery-copy-status').textContent = masteryCopyNotice();
  }
  $('#stats-mastery-error').hidden = !tagMasteryError;
  list.replaceChildren();
  for (const { tag, total, due, mastered, mastery, accuracy } of masteryRows) {
    const row = elem('li');
    const button = elem('button', 'tag-mastery-row');
    button.setAttribute('aria-controls', 'view-lexicon');
    button.append(elem('bdi', '', tagLabel(tag)));
    for (const [label, value] of [
      [msg('statsTotal'), total],
      [msg('tagMasteryDue'), due],
      [msg('mastered'), mastered + ' (' + tagPercent(mastery) + ')'],
      [msg('tagAccuracy'), tagPercent(accuracy)],
    ]) {
      const metric = elem('span', '', label + ' ');
      metric.append(elem('b', '', String(value)));
      button.append(metric);
    }
    button.onclick = () => openLexicon({ statsTag: tag });
    const review = elem('button', 'ghost tag-mastery-review', msg('tagMasteryReview'));
    review.disabled = !due;
    review.setAttribute('aria-label', msg('tagMasteryReview') + ' · ' + tagLabel(tag));
    if (due) review.onclick = () => openReview({ tag, start: true, returnToStats: true });
    row.append(button, review);
    if (!due) row.append(elem('small', 'tag-mastery-review-note', msg('tagReviewNoneDue')));
    list.append(row);
  }
}
masterySort.onchange = renderTagMastery;

function tagReviewStatus({ active, due, mastered, archived }) {
  if (due) return msg('tagReviewDue', { count: due });
  if (active) return msg('tagReviewNoneDue');
  if (mastered && archived) return msg('tagReviewInactive');
  return msg(mastered ? 'tagReviewMastered' : 'tagReviewArchived');
}

function renderReviewTags(tags, focusTag) {
  const section = $('#stats-tags'), list = $('#stats-tag-list');
  list.replaceChildren();
  tagExportNotice();
  // Older stats snapshots do not report tags.
  if (!tags) return;
  const names = Object.keys(tags).sort((a, b) => a.localeCompare(b));
  $('#stats-tags-empty').hidden = names.length > 0;
  list.hidden = $('#stats-tags-note').hidden = !names.length;
  let target;
  for (const tag of names) {
    const counts = tags[tag];
    const row = elem('li');
    const details = elem('div', 'tag-details');
    const active = msg('tagReviewActive', { count: counts.active });
    details.append(elem('bdi', '', '#' + tag), elem('small', '', active + ' · ' + tagReviewStatus(counts)));
    row.append(details);
    const exportButton = elem('button', 'ghost tag-review-export', msg('tagExport'));
    exportButton.setAttribute('title', msg('tagExportTip'));
    exportButton.setAttribute('aria-label', msg('tagExport') + ' · #' + tag);
    exportButton.onclick = () => exportTagTsv(tag, exportButton, false);
    row.append(exportButton);
    if (counts.due) {
      const actions = elem('span', 'queue-actions');
      for (const dictation of [false, true]) {
        const label = msg(dictation ? 'dictationStartAction' : 'queueStartAction');
        const button = elem('button', (dictation ? 'ghost' : 'ghost primary') + ' tag-review-start', label);
        button.setAttribute('aria-label', label + ' · #' + tag);
        button.onclick = () => openReview({ tag, start: true, dictation });
        actions.append(button);
      }
      row.append(actions);
    }
    row.tabIndex = -1;
    if (tag === focusTag) target = row;
    list.append(row);
  }
  section.hidden = false;
  if (target && document.activeElement === $('#stats-back')) target.focus();
}

function tagExportNotice(text = '', error = false, inReview = false) {
  const node = $(inReview ? '#rv-status' : '#stats-tag-message');
  if (!node) return;
  node.hidden = !text;
  node.classList.toggle('error', !!error);
  node.textContent = text;
}

async function exportTagTsv(tag, sourceButton = null, inReview = false) {
  if (bookWriting) return;
  const request = clearBookTransfer();
  setBookWriting(true);
  sourceButton?.setAttribute('aria-disabled', 'true');
  tagExportNotice(msg('wordSaving'), false, inReview);
  try {
    const path = await invoke('lexicon_export_tag_tsv', { tag, options: getAnkiExportOptions() });
    if (request === bookRequest) tagExportNotice(msg('ankiTagSaved', { tag, path }), false, inReview);
  } catch (err) {
    if (request !== bookRequest) return;
    tagExportNotice(err === 'empty' ? msg('ankiTagEmpty', { tag }) : msg('wordExportError'), true, inReview);
  } finally {
    sourceButton?.setAttribute('aria-disabled', 'false');
    setBookWriting(false);
  }
}

// A list can be read between submitting a write and receiving its reply.
function refreshVisibleStats() {
  lexMutationRevision++;
  achievements.refresh();
  if (curView === 'stats') loadVocabularyStats({ keepEditor: statsGoal.open });
}

async function loadVocabularyStats({
  focusTag = null, focusGoal = false, keepEditor = false, waitForUpcoming = true,
} = {}) {
  // Background reads supersede earlier snapshots without cancelling a goal
  // save. List-only changes (e.g. stars) must not cancel the current read.
  if (!keepEditor) statsRequest++;
  const read = ++statsRead, now = Date.now(), midnight = reviewMidnight(now);
  const planRevision = studyPlans.revision;
  const isCurrent = () => read === statsRead;
  statsMidnight = 0;
  if (!keepEditor) {
    statsGoal.setBusy(false);
    statsGoal.toggle(false, false);
    $('#stats-refresh').disabled = false;
  }
  masterySnapshot = null;
  renderTagMastery();
  $('#stats-mastery-empty').hidden = true;
  clearStatsGoal(keepEditor);
  backlogPanel.load(null);
  retentionPanel.load(null);
  dictationHistory.load(null);
  $('#stats-weak-review').disabled = true;
  $('#stats-tags').hidden = true;
  $('#stats-plans').hidden = true;
  $('#stats-content').hidden = $('#stats-empty').hidden = $('#stats-error').hidden = true;
  $('#stats-loading').hidden = false;
  try {
    let stats = await invoke('vocabulary_stats');
    if (!isCurrent() || curView !== 'stats') return;
    // A due second can pass before we even install the wake-up timer.
    // Catch up once, without replaying a copy or looping on stale replies.
    const next = stats?.weak_queue?.next_due;
    if (Number.isSafeInteger(next) && now < next * 1000 &&
        next * 1000 < midnight && next * 1000 <= Date.now()) {
      const fresh = await invoke('vocabulary_stats').catch(() => null);
      if (!isCurrent() || curView !== 'stats') return;
      if (fresh) stats = fresh;
    }
    $('#stats-total').textContent = String(stats.total);
    const hasDue = stats.due > 0;
    $('#stats-weak-review').disabled = $('#stats-weak-hint').hidden = !hasDue;
    $('#stats-weak-empty').hidden = hasDue;
    $('#stats-weak').hidden = false;
    for (const name of ['mastered', 'learning', 'due', 'archived']) {
      $(`#stats-${name}`).textContent = String(stats[name]);
      $(`#bar-${name}`).style.flexGrow = String(stats[name]);
    }
    for (const period of ['today', 'last_7', 'last_30']) {
      for (const metric of ['added', 'reviewed']) {
        const value = stats[period]?.[metric];
        $(`#stats-${period}-${metric}`).textContent = Number.isSafeInteger(value) && value >= 0 ? String(value) : '—';
      }
    }
    const report = renderStatsGoal(stats);
    statsTrendData = stats.activity_trend;
    renderStatsTrend();
    renderReviewForecast(stats, midnight);
    backlogPanel.load(stats);
    retentionPanel.load(stats);
    dictationHistory.load(stats);
    const upcoming = renderStatsQueueCopies(stats, midnight);
    $('#stats-empty').hidden = stats.total !== 0;
    // 删除所有词条后，近期评分仍属于已完成的复习。
    $('#stats-content').hidden = !stats.total && !stats.last_30?.reviewed;
    renderReviewTags(stats.tags, focusTag);
    studyPlans.loadStats(stats, planRevision);
    if (Number.isSafeInteger(stats.total) && stats.total > 0) {
      masterySnapshot = { tags: stats.tags, untagged: stats.untagged };
      renderTagMastery();
    }
    $('#stats-mastery-empty').hidden = masteryRows.length > 0;
    statsReport = report;
    $('#stats-export').hidden = false;
    if (!report) statsExportNotice('#stats-export-message', msg('statsExportIncomplete'), true);
    updateStatsExportButtons();
    if (stats.total || stats.tag_plans?.length || !$('#stats-daily').hidden || statsCalendar || statsForecast || masteryRows.length) {
      statsMidnight = midnight;
      scheduleStatsDay();
    }
    if (waitForUpcoming) return upcoming;
  } catch {
    if (isCurrent() && curView === 'stats') $('#stats-error').hidden = false;
  } finally {
    if (isCurrent()) {
      $('#stats-loading').hidden = true;
      if (focusGoal && curView === 'stats') {
        ($('#stats-daily').hidden ? $('#stats-refresh') : statsGoal.edit).focus();
      }
    }
  }
}
function openStats(focusTag = null) {
  showView('stats');
  el.stats.scrollTop = 0;
  $('#stats-back').focus();
  return loadVocabularyStats({ focusTag });
}
$('#lex-stats-open').onclick = () => openStats();
$('#stats-weak-review').onclick = () => {
  if (curView === 'stats' && !$('#stats-weak-review').disabled) return openReview({ weak: true });
};
$('#stats-back').onclick = () => openLexicon({ page: lexPage });
$('#stats-refresh').onclick = async () => {
  if ($('#stats-refresh').disabled) return;
  await loadVocabularyStats();
  if (curView === 'stats') return calibrationPanel.refresh();
};

// ---------- 回响：用你亲眼见过的句子复习 ----------
let dueCount = 0;
function setDue(n) {
  dueCount = n;
  el.dueBadge.hidden = el.dueBanner.hidden = !n;
  el.dueBadge.textContent = n > 99 ? '99+' : String(n);
  if (n) renderDueLabels(n);
  else {
    el.dueBanner.textContent = '';
    el.lexReview.textContent = msg('echo');
  }
}

function renderDueLabels(n) {
  el.dueBanner.textContent = msg('dueBanner', { count: n, minutes: Math.max(1, Math.round(n * 0.15)) });
  el.lexReview.textContent = msg('echo') + ' ' + n;
}
el.dueBanner.onclick = () => openReview();
el.lexReview.onclick = () => openReview();
$('#lex-today').onclick = () => openReview({ today: true });
const reviewDecks = window.GlanceReviewDecks({
  $, msg, invoke, tagLabel,
  tags: () => lexiconAllTags(lexEntries, { includeUntagged: true }),
  start: deck => openReview({ deck }),
});
const mistakes = window.GlanceMistakeCauses.create({
  $, elem, msg, invoke, show: () => showView('causes'), back: openLexicon, locale: () => i18n.locale,
  start: focus => openReview({ focus, dictation: focus.cause === 'spelling' }),
});
const wordParts = window.GlanceWordParts({
  mistakes, $, elem, msg, invoke, show: () => showView('parts'), back: openLexicon, refresh: refreshRatingViews,
});
const rootStories = window.GlanceRootStories({
  $, elem, msg, invoke, show: () => showView('stories'), entries: () => lexEntries,
  queue: () => openReview({ today: true }), refresh: refreshRatingViews,
  back(origin, changed) {
    if (!origin || lexTab !== 'words') return openLexicon();
    if (changed) return openLexicon({ storyOrigin: origin, page: lexPage });
    // Keep the current editor, including unsaved notes, when returning from its card.
    showView('lexicon');
    refreshWordCards();
    const owner = lexWordViews.get(origin)?.owner;
    if (owner) selectEntry(owner);
    (owner?.querySelector('.e-story') || $('#lex-stories')).focus();
  },
});
const familyExplorer = window.GlanceFamilyExplorer({
  $, elem, msg, invoke, rememberWord, show: () => showView('families'), entries: () => lexEntries,
  back: openLexicon, queue: () => openReview({ today: true }), refresh: refreshRatingViews,
});
const spellingRace = window.GlanceSpellingRace({
  mistakes, $, elem, msg, invoke, queueTime, show: () => showView('race'), back: openLexicon,
  queue: () => openReview({ today: true }), refresh: refreshRatingViews,
});
const collocations = window.GlanceCollocations({
  mistakes, $, elem, msg, invoke, show: () => showView('collocation'), back: openLexicon,
  queue: () => openReview({ today: true }), refresh: refreshRatingViews,
});
const listening = window.GlanceListening({
  mistakes, $, elem, msg, invoke, speech, show: () => showView('listening'), back: openLexicon,
  queue: () => openReview({ today: true }), refresh: refreshRatingViews,
});
const clinic = window.GlanceGrammarClinic({
  $, elem, msg, show: () => showView('clinic'), back: openLexicon,
});
const grammar = window.GlanceGrammarPractice({
  $, elem, msg, show: () => showView('grammar'), back: openLexicon, locale: () => i18n.locale,
});
const pairs = window.GlancePairTraining.create({
  $, elem, msg, invoke, speech, show: () => showView('pairs'), back: openLexicon, rememberWord,
  entries: () => lexEntries, locale: () => i18n.locale, queue: () => openReview({ today: true }),
});
const shadow = window.GlanceShadowing.create({
  $, elem, msg, invoke, speech, show: () => showView('shadow'), back: openLexicon,
  entries: () => lexEntries, locale: () => i18n.locale, queue: () => openReview({ today: true }),
});
const role = window.GlanceRoleplay.create({
  $, elem, msg, invoke, show: () => showView('role'), back: openLexicon, rememberWord,
  entries: () => lexEntries, locale: () => i18n.locale,
});
const achievements = window.GlanceAchievements({
  $, elem, msg, invoke, show: () => showView('achievements'), back: openLexicon,
});
const timed = window.GlanceTimedReader({
  $, elem, msg, invoke, show: () => showView('timed'), back: openLexicon, rememberWord,
  entries: () => lexEntries, locale: () => i18n.locale,
});
const reader = window.GlanceReader({
  mistakes, $, elem, msg, invoke, show: () => showView('reader'), back: openLexicon,
  entries: () => lexEntries, rememberWord, queue: () => openReview({ today: true }),
  onFinished: achievements.finish,
});
const article = window.GlanceArticlePreview({
  $, elem, msg, invoke, show: () => showView('article'), back: openLexicon, rememberWord, locale: () => i18n.locale,
});
const checkIns = window.GlanceCheckIns({
  $, elem, msg, invoke, show: () => showView('checkIn'), back: openLexicon, locale: () => i18n.locale,
  onChange: achievements.refresh,
});
const reviewPlanner = window.GlanceReviewPlanner({
  $, elem, msg, invoke, listen, show: () => showView('planner'), back: openLexicon,
  onGoal: achievements.refresh,
  queue: () => openReview({ today: true }),
  validReviewDays, midnight: reviewMidnight, locale: () => i18n.locale,
});
const confusion = window.GlanceConfusion({
  mistakes, $, elem, msg, invoke, show: () => showView('confusion'), back: openLexicon,
  entries: () => lexEntries, queue: () => openReview({ today: true }),
});
const vocab = window.GlanceVocabulary({
  mistakes, $, elem, msg, invoke, show: () => showView('vocab'), back: openLexicon, validReviewDays, locale: () => i18n.locale,
});
const exam = window.GlanceExamPlan({
  mistakes, $, elem, msg, invoke, show: () => showView('exam'), back: openLexicon, validReviewDays,
  queue: () => openReview({ today: true }), midnight: reviewMidnight,
  onRating: () => { refreshRatingViews(); achievements.refresh(); },
});
const writing = window.GlanceWriting({
  mistakes, $, elem, msg, invoke, show: () => showView('writing'), back: openLexicon,
  entries: () => lexEntries, queue: () => openReview({ today: true }), locale: () => i18n.locale,
});
const leech = window.GlanceLeechPlan({
  $, elem, msg, invoke, show: () => showView('leech'), back: openLexicon, locale: () => i18n.locale,
  start: () => openReview({ focus: LEECH_BOOK }), queue: () => openReview({ today: true }),
});
const guess = window.GlanceContextGuess({
  mistakes, $, elem, msg, invoke, show: () => showView('guess'), back: openLexicon,
  entries: () => lexEntries, queue: () => openReview({ today: true }), locale: () => i18n.locale,
});
const sentencePractice = window.GlanceSentencePractice({
  mistakes, $, elem, msg, invoke, show: () => showView('sentence'), back: openLexicon,
  queue: () => openReview({ today: true }), refresh: refreshRatingViews,
});

// ---------- 回响 v2：SM-2 四档评分 · 连续天数 · 双模式 ----------
let rvQueue = [], rvIndex = 0, rvRevealed = false, rvCur = null;
let rvMissed = [], rvPractice = false, rvSession = 0, rvBusy = false;
let rvToday = false, rvFocus = null, rvDictation = false, rvStartRequested = false, rvPlan = null, rvPage = 0, rvTimer = null;
let rvTag = null, rvWeak = false, rvScopedRemaining = 0, rvReturnToStats = false;
let rvDeck = null, rvDeckChecks = [];
let rvRoundPlan = null;
let rvTimed = null, focusPreset = 0;
let rvOverdue = false, rvOverdueCount = 0, rvLocalTimer = null, rvRefreshId = 0;
let flashcardsBusy = false, flashcardsNotice = null;
let queueCopy = null;
let rvAfterGrade = null, rvGrading = false, rvUndo = null;
let rvDictationCorrect = 0, rvDictationWrong = 0, rvDictationSkipped = 0;
let rvDictationId = null;
let rvDictationFeedback = null;
let rvTraining = null;
let rvAnswers = [], rvStartedAt = 0, rvReceipt = null, rvLastReceipt = null;
let rvReceiptCopyRequest = 0;
const QUEUE_PAGE_SIZE = 30;
const OVERDUE_ROUND_LIMIT = 30; // Match lexicon::ROUND_LIMIT, independently of list pagination.
const rvActions = document.querySelector('.review .rv-actions');
const rvGrades = document.querySelectorAll('.rv-grade');
let rvMode = 'cloze';   // 出题方式：cloze 原句挖空 / recall 看释义想词
let rvSights = [];      // 当前卡可用于挖空的遇见记录
let rvSightIdx = 0;
let rvEcho = { today_reviewed: 0, daily_goal: 15, current_streak: 0, best_streak: 0 };
const GOAL_STEPS = [10, 15, 20, 30];
const rvGoal = bindGoalEditor('rv', () => rvEcho.daily_goal, saveGoal, open => {
  $('#rv-stats').disabled = rvBusy || open;
  $('#rv-undo').disabled = rvBusy || open || !rvUndo;
  updateQueueButtons();
});
let rvDayRefresh = null;

function clearReview({ keepScope = false } = {}) {
  mistakes.clear();
  $('#cause-play').hidden = true;
  if (speech.channel === 'cause') speech.stop();
  ++rvSession; // Late reads and writes must never replace another round or steal focus.
  clearTimeout(rvTimed?.timer);
  rvTimed = null;
  $('#focus-preview').hidden = $('#focus-clock').hidden = true;
  rvGoal.edit.hidden = false;
  clearQueue();
  clearDictationFeedback();
  clearTimeout(rvDayRefresh?.timer);
  rvDayRefresh = null;
  $('#rv-daily').hidden = true;
  $('#rv-goal-met').textContent = '';
  // A dismissed request will ignore its reply. Release shared controls here.
  if (rvBusy) reviewBusy(false);
  rvGoal.toggle(false, false);
  // A failed return to Wordbook can still reload the original review scope.
  if (!keepScope) {
    rvDeck = null;
    rvToday = false;
    rvTag = null;
    rvWeak = false;
    rvOverdue = false;
    rvReturnToStats = false;
  }
  rvDeckChecks = [];
  rvScopedRemaining = 0;
  renderRoundPlan(null);
  rvStartRequested = false;
  rvAfterGrade = null;
  rvGrading = false;
  rvUndo = null;
  $('#rv-undo').hidden = true;
  $('#rv-tag').hidden = true;
  $('#rv-tag').textContent = '';
  $('#rv-export-tag').hidden = true;
  // A new dictation round never renders a regular prompt or answer.
  $('#rv-prompt').textContent = $('#rv-word').textContent = '';
  $('#rv-gloss').textContent = $('#rv-def').textContent = '';
  rvFocus = null;
  rvDictation = false;
  rvDictationId = null;
  rvTraining = null;
  $('#rv-training-note').hidden = true;
  $('#rv-training-note').textContent = '';
  rvQueue = []; rvMissed = []; rvSights = [];
  rvIndex = 0; rvCur = null; rvPractice = false; rvRevealed = false;
  rvDictationCorrect = rvDictationWrong = rvDictationSkipped = 0;
  rvAnswers = []; rvStartedAt = 0; rvReceipt = null;
  renderReviewReceipt(null);
}

function reviewBusy(busy) {
  rvBusy = busy;
  $('#focus-toggle').disabled = busy;
  $('#rv-undo').disabled = busy || rvGoal.open || !rvUndo;
  $('#rv-practice').disabled = $('#rv-receipt-copy').disabled = busy;
  $('#rv-stats').disabled = busy || rvGoal.open;
  $('#rv-queue').disabled = $('#rv-more').disabled = busy;
  updateQueueButtons();
  $('#rv-refresh').disabled = $('#queue-start').disabled = busy;
  $('#queue-dictation').disabled = $('#wrong-start').disabled = $('#wrong-dictation').disabled = busy;
  $('#rv-dictation-check').disabled = busy;
  $('#rv-dictation-skip').disabled = busy;
  $('#rv-dictation-input').readOnly = busy;
  rvGoal.setBusy(busy);
  for (const button of rvGrades) button.disabled = busy;
}

function reviewStatus(key = '', reload = false) {
  const status = $('#rv-status');
  status.dataset.messageKey = key;
  status.hidden = !key;
  status.classList.toggle('error', !!key && key !== 'reviewLoading' && key !== 'overdueReturning');
  status.textContent = key ? msg(key) : '';
  $('#rv-reload').hidden = !reload;
  // A background refresh can fail while the current queue is still usable.
  if (reload && !rvPlan) $('#rv-reload').focus();
}

function clearQueueTimers() {
  clearTimeout(rvTimer);
  clearTimeout(rvLocalTimer);
  rvTimer = rvLocalTimer = null;
}

function clearQueue() {
  clearQueueTimers();
  rvPlan = null;
  rvOverdueCount = 0;
  setQueueCopyStatus();
  setFlashcardsNotice(null);
  $('#rv-today').hidden = $('#rv-refresh').hidden = true;
  $('#queue-rows').replaceChildren();
}

function queueTime(seconds) {
  const date = new Date(seconds * 1000);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 16).replace('T', ' ') : '';
}

function renderQueuePage(page, keepScroll = false) {
  const active = document.activeElement;
  const { items, ready_count } = rvPlan;
  const pages = Math.ceil(items.length / QUEUE_PAGE_SIZE);
  rvPage = Math.max(0, Math.min(page, pages - 1));
  const scroll = $('#queue-scroll');
  const top = keepScroll && rvPage === page ? scroll.scrollTop : 0;
  const start = rvPage * QUEUE_PAGE_SIZE;
  const rows = items.slice(start, start + QUEUE_PAGE_SIZE).map((item, index) => {
    const later = start + index >= ready_count;
    const row = elem('tr', later ? 'queue-later' : '');
    const word = elem('td');
    if (later) word.append(elem('small', '', msg('queueLater')));
    if (item.reading_quiz) word.append(elem('small', '', msg('quizTitle')));
    word.append(item.word);
    row.append(word, elem('td', '', formatIntervalDays(item.interval_days)), elem('td', '', queueTime(item.due)));
    return row;
  });
  $('#queue-rows').replaceChildren(...rows);
  scroll.scrollTop = top;
  $('#queue-pages').hidden = pages < 2;
  $('#queue-page').textContent = pages ? `${rvPage + 1} / ${pages}` : '';
  const prev = $('#queue-prev'), next = $('#queue-next');
  prev.disabled = rvPage === 0;
  next.disabled = rvPage + 1 >= pages;
  if (pages > 1) {
    if (prev.disabled && active === prev) next.focus();
    else if (next.disabled && active === next) prev.focus();
  }
}

function reviewMidnight(at = Date.now()) {
  const day = 86_400_000;
  return at - at % day + day;
}

// Set the wall clock to handle 23- and 25-hour days. Queue timestamps are in seconds.
function localMidnight(at = Date.now(), next = false) {
  return new Date(at).setHours(next ? 24 : 0, 0, 0, 0) / 1000;
}

function overdueItems(plan, before = localMidnight()) {
  return plan.items.filter(({ due }) => Number.isSafeInteger(due) && due >= 0 && due < before);
}

function playableOverdue(plan, before) {
  return overdueItems(plan, before).filter(item => !item.plan_blocked);
}

function oldestOverdueFirst(plan, before) {
  // Stable sort by date alone preserves the original risk order within a day.
  return overdueItems(plan, before)
    .sort((a, b) => localMidnight(a.due * 1000) - localMidnight(b.due * 1000));
}

async function overdueRound(plan, before) {
  const items = oldestOverdueFirst(plan, before).filter(item => !item.plan_blocked)
    .slice(0, OVERDUE_ROUND_LIMIT).map(({ word, due }) => [word, due]);
  if (!items.length) return null;
  const round = await invoke('echo_overdue_round', { items, before, tag: rvTag });
  // A plan can admit an ordered subset of the snapshot. Never assign a
  // skipped card's due second to the next one.
  if (round.cards.length !== (round.plan?.eligible ?? items.length)) throw 'reviewChanged';
  let pos = 0;
  const cards = round.cards.map(card => {
    while (pos < items.length && items[pos][0] !== card.word) pos++;
    if (pos === items.length) throw 'reviewChanged';
    return { ...card, due: items[pos++][1] };
  });
  return { ...round, cards };
}

function hasScopedQueue() {
  return !!rvDeck || rvOverdue || rvWeak || rvTag !== null;
}

function readQueue() {
  if (rvDeck) return reviewDecks.round(rvDeck);
  if (rvWeak) return invoke('echo_weak');
  return rvTag === null ? invoke('echo_today') : invoke('echo_tag', { tag: rvTag });
}

function updateQueueButtons() {
  const busy = rvBusy || rvGoal.open || flashcardsBusy || queueCopy?.status === 'copying';
  $('#queue-focus').disabled = busy || !rvPlan || rvTag !== null;
  $('#queue-overdue').disabled = busy || !rvOverdueCount;
  $('#queue-flashcards').disabled = busy || !rvPlan?.items.length;
  $('#queue-copy').disabled = busy || !queueCopy || queueCopy.status === 'stale';
}

function renderQueueCopyStatus() {
  const status = queueCopy?.status;
  const text = status === 'copying' ? msg('queueCopying') : status === 'copied' ? msg('queueCopied')
    : status === 'stale' ? msg('queueCopyStale') : status === 'failed' ? msg('reviewReceiptCopyFailed') : '';
  statsExportNotice('#queue-copy-status', text, status === 'stale' || status === 'failed');
}

function setQueueCopyStatus(status) {
  // A new object invalidates old reads and receipts, even if a refresh reuses the same plan.
  queueCopy = status ? { status } : null;
  renderQueueCopyStatus();
  updateQueueButtons();
  return queueCopy;
}

function currentQueueTime(plan) {
  const now = Date.now();
  return plan.as_of * 1000 <= now && reviewMidnight(plan.as_of * 1000) === reviewMidnight(now) &&
    (plan.next_due == null || plan.next_due * 1000 > now);
}

function validQueueForCopy(plan) {
  if (!Array.isArray(plan?.items) || !Number.isSafeInteger(plan.as_of) || !currentQueueTime(plan)) return false;
  const midnight = reviewMidnight(plan.as_of * 1000);
  return plan.items.every(item => typeof item?.word === 'string' && item.word.trim() &&
    Number.isSafeInteger(item.due) && item.due >= 0 && item.due * 1000 < midnight);
}

function initialQueueCopyStatus(plan) {
  if (!plan.items.length) return;
  return validQueueForCopy(plan) ? 'ready' : 'stale';
}

// Both formats verify every word and due time in the original queue order.
function queueSnapshot(plan) {
  return {
    words: plan.items.map(item => item.word), due: plan.items.map(item => item.due),
    asOf: plan.as_of,
  };
}

// Match ANKI_HEADER in lexicon.rs. Extra directives could change the import.
function completeQueueTsv(text, count) {
  const header = '#separator:tab\n#html:true\n#tags column:3\n#columns:Front\tBack\tTags\n';
  if (typeof text !== 'string' || !text.startsWith(header) || text.includes('\r')) return false;
  const notes = text.slice(header.length).split('\n');
  if (text.endsWith('\n')) notes.pop();
  return notes.length === count && notes.every(line => {
    const fields = line.split('\t');
    return fields.length === 3 && fields[0].trim() && !line.startsWith('#');
  });
}

function validStatsQueue(plan, before) {
  return validQueueForCopy(plan) && isCurrentStatsDay() &&
    (before === null || (localMidnight() === before && localMidnight(plan.as_of * 1000) === before));
}

async function copyQueueAnki(current, before) {
  const plan = await invoke('echo_today').catch(() => null);
  if (!current()) return;
  if (!validStatsQueue(plan, before)) return 'stale';
  const overdue = before !== null;
  const count = overdue ? overdueItems(plan, before).length : plan.items.length;
  if (!count) return 'empty';

  // Native validation needs every page in the original risk order, even for a subset.
  const snapshot = queueSnapshot(plan);
  return overdue
    ? copyTimedQueueAnki(current, plan, before, count, 'review_overdue_anki_tsv', { ...snapshot, before })
    : copyTimedQueueAnki(current, plan, before, count, 'review_queue_anki_tsv', snapshot);
}

async function copyWeakMarkdown(current, plan) {
  const meanings = await invoke('review_weak_meanings', { snapshot: plan }).catch(() => null);
  if (!current()) return;
  if (!validQueueMeanings(plan, meanings)) return 'stale';
  const title = msg('statsWeakCount', { count: plan.items.length });
  const rows = plan.items.map(({ word }, i) => {
    const meaning = markdownText(meanings[i]);
    return '- [ ] **' + markdownText(word) + '**' + (meaning ? ' — ' + meaning : '');
  });
  return writeTimedQueue(current, plan, null, '# ' + title + '\n\n' + rows.join('\n') + '\n');
}

function copyWeakAnki(current, plan) {
  return copyTimedQueueAnki(current, plan, null, plan.items.length, 'review_weak_anki_tsv', { snapshot: plan });
}

async function copyTimedQueueAnki(current, plan, before, count, command, args) {
  const text = await invoke(command, args).catch(() => null);
  if (!current()) return;
  if (!completeQueueTsv(text, count)) return 'stale';
  return writeTimedQueue(current, plan, before, text);
}

async function writeTimedQueue(current, plan, before, text) {
  if (!currentQueueTime(plan) || (before !== null && localMidnight() !== before)) return 'stale';
  try {
    await invoke('copy', { text });
  } finally {
    // A new stats read invalidates either receipt without repeating the write.
    if (current() && !currentQueueTime(plan)) {
      await loadVocabularyStats({ keepEditor: statsGoal.open, waitForUpcoming: false });
    }
  }
  return 'copied';
}

function validQueueMeanings(plan, meanings) {
  return Array.isArray(meanings) && meanings.length === plan.items.length &&
    plan.items.every((_, i) => typeof meanings[i] === 'string');
}

// Attach meanings before filtering or reordering any rows.
async function queueWithMeanings(plan, tag) {
  const meanings = await invoke('review_queue_meanings', { ...queueSnapshot(plan), tag }).catch(() => null);
  if (!validQueueMeanings(plan, meanings)) return null;
  return {
    as_of: plan.as_of,
    items: plan.items.map(({ word, due }, i) => ({ word, due, meaning: meanings[i] })),
  };
}

function queueMarkdown({ items, as_of }) {
  const date = queueTime(as_of).slice(0, 10);
  const title = [msg('queueTitle'), date + ' (UTC)'];
  if (rvTag !== null) title.push(tagLabel(rvTag, true));
  const headers = [msg('queueWord'), msg('gloss'), msg('queueDueDate'), msg('queueOverdueDays')];
  const today = Math.floor(as_of / 86_400);
  const rows = items.map(({ word, due, meaning }) => [
    markdownText(word), markdownText(meaning), queueTime(due).slice(0, 10), today - Math.floor(due / 86_400),
  ]);
  return '# ' + title.join(' · ') + '\n\n' + markdownTable(headers, rows) + '\n';
}

// Compare calendar dates, not elapsed hours across daylight saving transitions.
function localDayNumber(seconds) {
  const date = new Date(seconds * 1000);
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
}

async function copyTomorrowQueue(current, before) {
  // Unlike today's UTC queue, this snapshot already includes each word's meaning.
  const entries = await invoke('lexicon_list').catch(() => null);
  if (!current()) return;
  if (!Array.isArray(entries) || localMidnight() !== before || !isCurrentStatsDay()) return 'stale';
  const preview = tomorrowPreview(entries, before * 1000);
  if (!preview.rows.length) return 'empty';
  const headers = [msg('queueWord'), msg('gloss'), msg('tomorrowTime')];
  const rows = preview.rows.map(({ word, meaning, time }) => [
    markdownText(word), markdownText(meaning), time,
  ]);
  const title = msg('statsTomorrow') + ' · ' + tomorrowSummary(preview);
  const text = '# ' + title + '\n\n' + markdownTable(headers, rows) + '\n';
  if (localMidnight() !== before || !isCurrentStatsDay()) return 'stale';
  await invoke('copy', { text });
  return 'copied';
}

async function copyTomorrowAnki(current, before) {
  // Use the same local-calendar preview as the Markdown action, then let the
  // native side verify every word and due second before formatting the TSV.
  const entries = await invoke('lexicon_list').catch(() => null);
  if (!current()) return;
  if (!Array.isArray(entries) || localMidnight() !== before || !isCurrentStatsDay()) return 'stale';
  const rows = tomorrowPreview(entries, before * 1000).rows;
  if (!rows.length) return 'empty';
  const snapshot = { words: rows.map(row => row.word), due: rows.map(row => row.due) };
  return copyLocalQueueAnki(current, before, 'review_tomorrow_anki_tsv', snapshot);
}

async function copyUpcomingAnki(current, before) {
  const queue = statsQueues['upcoming-anki'];
  const result = await copyLocalQueueAnki(current, before, 'review_upcoming_anki_tsv', queue.snapshot);
  if (result === 'stale' && current()) {
    queue.snapshot = null;
    renderUpcomingCount();
  }
  return result;
}

async function copyLocalQueueAnki(current, before, command, snapshot) {
  const text = await invoke(command, snapshot).catch(() => null);
  if (!current()) return;
  if (!completeQueueTsv(text, snapshot.words.length) || localMidnight() !== before || !isCurrentStatsDay() ||
      (snapshot.start != null && !currentUpcomingWindow(snapshot))) return 'stale';
  await invoke('copy', { text });
  return 'copied';
}

async function copyOverdueQueue(current, before) {
  const plan = await invoke('echo_today').catch(() => null);
  if (!current()) return;
  if (!validStatsQueue(plan, before)) return 'stale';
  if (!overdueItems(plan, before).length) return 'empty';

  const queue = await queueWithMeanings(plan, null);
  if (!current()) return;
  if (!queue || localMidnight() !== before || !currentQueueTime(plan)) return 'stale';
  const today = localDayNumber(before);
  const headers = [msg('queueWord'), msg('gloss'), msg('queueOverdueDays')];
  const rows = oldestOverdueFirst(queue, before).map(({ word, due, meaning }) => [
    markdownText(word), markdownText(meaning), today - localDayNumber(due),
  ]);
  const title = msg('statsOverdue') + ' · ' + todayStr(new Date(before * 1000));
  const text = '# ' + title + '\n\n' + markdownTable(headers, rows) + '\n';
  if (localMidnight() !== before || !currentQueueTime(plan)) return 'stale';
  await invoke('copy', { text });
  return 'copied';
}

$('#queue-copy').onclick = async () => {
  if (curView !== 'review' || $('#queue-copy').disabled) return;
  // Sleep can delay the next-due or midnight timer. Only continue with our own fresh read.
  if (!currentQueueTime(rvPlan)) {
    const refreshed = await refreshQueue(rvPlan, rvSession);
    if (!refreshed || refreshed !== queueCopy || $('#queue-copy').disabled) return;
    if (!currentQueueTime(rvPlan)) return setQueueCopyStatus('stale');
  }
  const plan = rvPlan, request = setQueueCopyStatus('copying');
  const current = () => curView === 'review' && request === queueCopy;
  const queue = await queueWithMeanings(plan, rvTag);
  if (!current()) return;
  const text = queue ? queueMarkdown(queue) : '';
  if (!currentQueueTime(plan)) return refreshQueue(plan, rvSession);
  if (!text) return setQueueCopyStatus('stale');
  let failed = false;
  try {
    await invoke('copy', { text });
  } catch {
    failed = true;
  }
  if (!current()) return;
  // Never replay a clipboard write, even if it completed after midnight.
  if (!currentQueueTime(plan)) return refreshQueue(plan, rvSession);
  setQueueCopyStatus(failed ? 'failed' : 'copied');
};

function setFlashcardsNotice(getText, error = false) {
  flashcardsNotice = getText;
  statsExportNotice('#queue-flashcards-message', getText?.(), error);
  updateQueueButtons();
}

function showFlashcardsHint() {
  if (!rvPlan) return setFlashcardsNotice(null);
  if (!rvPlan.items.length) return setFlashcardsNotice(() => msg('flashcardsEmpty'));
  setFlashcardsNotice(() => msg(flashcardsBusy ? 'flashcardsBusy' : 'flashcardsNote'));
}

$('#queue-flashcards').onclick = async () => {
  if (curView !== 'review' || $('#queue-flashcards').disabled) return;
  const plan = rvPlan, session = rvSession;
  const current = () => rvPlan === plan && rvSession === session;
  // The app may have slept through the scheduled UTC midnight refresh.
  if (Date.now() >= reviewMidnight(plan.as_of * 1000)) {
    return openReview({ today: true, tag: rvTag });
  }
  flashcardsBusy = true;
  showFlashcardsHint();
  try {
    // The displayed page and playable batch can both omit words in today's queue.
    const path = await invoke('export_review_flashcards', {
      words: plan.items.map(item => item.word), asOf: plan.as_of, tag: rvTag,
      lang: i18n.locale, labels: [msg('flashcardsTitle'), msg('flashcardsFront'), msg('flashcardsBack')],
    });
    if (current()) setFlashcardsNotice(() => msg('exported', { path }));
  } catch {
    if (current()) setFlashcardsNotice(() => msg('flashcardsFailed'), true);
  } finally {
    flashcardsBusy = false;
    if (current()) updateQueueButtons();
    else showFlashcardsHint();
  }
};

function limitedRound(plan) {
  return !!(plan?.blocked_new || plan?.blocked_review);
}

function renderRoundPlan(plan) {
  rvRoundPlan = plan ?? null;
  const note = $('#rv-plan-note'), parts = [];
  if (plan?.blocked_new) parts.push(msg('planNewBlocked', { tag: plan.blocked_new }));
  if (plan?.blocked_review) parts.push(msg('planReviewBlocked', { tag: plan.blocked_review }));
  note.hidden = !parts.length;
  note.textContent = parts.join(' ');
}

// Language changes must not reset a pending copy or reschedule the queue timer.
function renderQueueContent(page, first = false) {
  // Hiding a focused control can blur it before we can check activeElement.
  const plan = rvPlan, active = document.activeElement;
  if (rvTag !== null) $('#rv-tag').textContent = tagLabel(rvTag);
  renderDailyGoal();
  const ready = plan.ready_count, later = plan.items.length - ready;
  renderRoundPlan(plan.round.plan);
  const playable = plan.round.cards.length > 0;
  $('#queue-summary').textContent = msg('queueSummary', { ready, later });
  const start = $('#queue-start');
  $('#queue-focus').hidden = rvTag !== null;
  start.hidden = !playable;
  start.textContent = msg('queueStart', { count: plan.round.cards.length });
  const overdue = $('#queue-overdue');
  rvOverdueCount = playableOverdue(plan).length;
  overdue.textContent = msg('overdueReviewAction') + ' · ' + rvOverdueCount;
  $('#queue-overdue-note').textContent = msg(rvOverdueCount ? 'overdueReviewOrder'
    : overdueItems(plan).length ? 'planNoneLeft' : 'overdueReviewEmpty');
  updateQueueButtons();
  const dictation = $('#queue-dictation');
  dictation.hidden = !playable;
  dictation.textContent = msg('dictationStartAction') + (plan.round.cards.length ? ` · ${plan.round.cards.length}` : '');
  const empty = $('#queue-empty'), scroll = $('#queue-scroll');
  const tagEmpty = rvTag !== null && !ready;
  const capped = !playable && limitedRound(rvRoundPlan);
  empty.hidden = !capped && !tagEmpty && !!plan.items.length;
  $('#queue-order').hidden = scroll.hidden = !plan.items.length;
  const time = plan.next_due && queueTime(plan.next_due);
  empty.textContent = capped ? msg('planNoneLeft') : tagEmpty ? msg('tagReviewNoneDue') : time ? msg('queueNext', { time }) : msg('nothingDue');
  if (tagEmpty && time) empty.textContent += ' · ' + msg('queueNext', { time });
  renderQueuePage(page, !first);
  if (first || (active === overdue && overdue.disabled) || (!playable && (active === start || active === dictation)) || (active === scroll && scroll.hidden)
      || ($('#queue-pages').hidden && (active === $('#queue-prev') || active === $('#queue-next')))) {
    (playable ? start : $('#rv-refresh')).focus();
  }
}

function showQueue(plan, page = 0) {
  const first = !rvPlan;
  rvPlan = plan;
  setQueueCopyStatus(initialQueueCopyStatus(plan));
  showFlashcardsHint();
  rvEcho = plan.round.progress;
  $('#rv-today').hidden = $('#rv-refresh').hidden = false;
  renderQueueContent(page, first);

  // Recheck the backend at the next due time or either midnight. A late
  // response must not replace a round that started while it was in flight.
  const midnight = reviewMidnight(plan.as_of * 1000);
  const wake = plan.next_due ? Math.min(plan.next_due * 1000, midnight) : midnight;
  const session = rvSession;
  const refresh = () => refreshQueue(plan, session);
  rvTimer = setTimeout(refresh, Math.max(0, wake - Date.now()));
  const local = localMidnight(plan.as_of * 1000, true) * 1000;
  if (local < wake) rvLocalTimer = setTimeout(refresh, Math.max(0, local - Date.now()));
}

// Timer and wake-from-sleep reads preserve the current page and any open goal editor.
async function refreshQueue(plan, session) {
  if (rvSession !== session || rvPlan !== plan) return;
  const request = ++rvRefreshId;
  const current = () => rvSession === session && rvPlan === plan && request === rvRefreshId;
  clearQueueTimers();
  setQueueCopyStatus(); // Invalidate outstanding lookups and clipboard receipts before reading.
  try {
    const before = rvEcho;
    const refreshed = await readQueue();
    if (!current()) return;
    // A goal saved during this read must survive the older queue response.
    if (rvEcho !== before) refreshed.round.progress.daily_goal = rvEcho.daily_goal;
    reviewStatus();
    showQueue(refreshed, rvPage);
    return queueCopy;
  } catch {
    if (!current()) return;
    reviewStatus('reviewLoadFailed', true);
    rvTimer = setTimeout(() => refreshQueue(plan, session), 60000);
  }
}

function setViewTitle(view, title, key) {
  title.dataset.i18n = key;
  title.textContent = msg(key);
  view.setAttribute('data-i18n-aria-label', key);
  view.setAttribute('aria-label', title.textContent);
}

function setReviewTitle(key) {
  setViewTitle(el.review, $('#rv-title'), rvFocus?.cause ? rvFocus.review : rvDeck ? 'deckTitle' : rvTraining ? 'dictationTraining'
    : rvOverdue ? 'overdueReviewTitle' : rvWeak ? 'weakReviewTitle' : key);
}

function startRound(round, midnight) {
  clearQueue();
  reviewStatus();
  setReviewTitle(rvTimed ? 'focusTitle' : rvDictation ? 'dictationReview' : rvFocus?.review ?? 'echo');
  $('#rv-mode').hidden = rvDictation || !!rvFocus?.cause;
  $('#rv-bar').hidden = false;
  $('#rv-stats').hidden = rvGoal.edit.hidden = !!rvTimed;
  $('#rv-queue').hidden = !rvToday || !!rvTimed;
  rvQueue = round.cards;
  rvDictationId = rvDictation ? Date.now() + '-' + rvSession : null;
  renderRoundPlan(round.plan);
  rvUndo = null;
  rvEcho = round.progress;
  rvAnswers = [];
  rvStartedAt = performance.now();
  rvReceipt = null;
  renderReviewReceipt(null);
  scheduleReviewDay(midnight);
  nextCard();
}

function startQueueRound(dictation, plan = rvPlan) {
  if (rvBusy || !plan?.round.cards.length) return;
  rvDictation = dictation;
  startRound(plan.round, reviewMidnight(plan.as_of * 1000));
}

function renderFocusPreview() {
  const { round, carried } = rvTimed.preview;
  const count = round.cards.length;
  $('#focus-preview').hidden = false;
  $('#focus-plan').textContent = count ? msg('focusPlan', { count, carried })
    : msg(limitedRound(round.plan) ? 'planNoneLeft' : 'nothingDue');
  const extra = rvEcho.today_reviewed >= rvEcho.daily_goal;
  $('#focus-goal').textContent = reviewStats() + (extra && count ? ' · ' + msg('focusExtra') : '');
  const [work, rest] = focusTools.presets[focusPreset];
  $('#focus-preset').textContent = msg('focusInterval', { work, rest });
  $('#focus-start').disabled = !count;
}

async function openFocusSession(start = false) {
  if (start && (rvBusy || !rvTimed?.preview?.round.cards.length)) return;
  clearReview();
  const session = rvSession;
  rvToday = true;
  rvTimed = {};
  setReviewTitle('focusTitle');
  $('#rv-mode').hidden = $('#rv-stats').hidden = $('#rv-bar').hidden = true;
  $('#rv-queue').hidden = false;
  beginReviewRead('reviewLoading');
  let plan;
  try {
    // Recheck the live UTC day, tag limits and remaining goal on Start.
    plan = await invoke('echo_focus_session', { start });
  } catch (err) {
    if (session !== rvSession) return;
    reviewBusy(false);
    reviewStatus(err === 'focusSaveFailed' ? err : 'reviewLoadFailed', true);
    return;
  }
  if (session !== rvSession) return;
  reviewBusy(false);
  reviewStatus();
  const { round } = plan;
  if (!start || !round.cards.length) {
    rvTimed.preview = plan;
    rvEcho = round.progress;
    renderRoundPlan(round.plan);
    renderFocusPreview();
    $('#rv-refresh').hidden = false;
    $(round.cards.length ? '#focus-start' : '#rv-refresh').focus();
    return;
  }
  rvTimed.step = focusTools.createClock(focusTools.presets[focusPreset], performance.now());
  startRound(round, reviewMidnight(plan.as_of * 1000));
}

function syncFocus(action = 'tick') {
  const session = rvTimed;
  if (!session?.step) return;
  clearTimeout(session.timer);
  const previous = session.state?.phase;
  const state = session.state = session.step(action, performance.now());
  const { phase, remaining } = state;
  const clock = $('#focus-clock');
  clock.hidden = phase === 'finished';
  $('#rv-queue').hidden = !clock.hidden;
  if (clock.hidden) return;
  const resting = phase !== 'running';
  clock.classList.toggle('resting', resting);
  $('#rv-card').hidden = rvActions.hidden = $('#rv-mode').hidden = resting;
  $('#rv-undo').disabled = resting || rvBusy || !rvUndo;
  const label = msg(phase === 'running' ? 'focusRunning' : phase === 'paused' ? 'focusPaused'
    : phase === 'break' ? 'focusRest' : 'focusReady');
  if ($('#focus-phase').textContent !== label) $('#focus-phase').textContent = label;
  $('#focus-time').textContent = focusTools.countdown(remaining);
  const toggle = $('#focus-toggle');
  toggle.textContent = msg(phase === 'running' ? 'pause' : phase === 'break' ? 'focusSkip' : 'focusResume');
  if (resting && phase !== previous && !rvBusy) toggle.focus();
  if (action === 'resume') $(rvRevealed ? '#rv-answer' : '#rv-show').focus();
  if (phase === 'running' || phase === 'break') {
    session.timer = setTimeout(() => {
      if (rvTimed === session) syncFocus();
    }, Math.min(1000, remaining));
  }
}

// A suspended webview can receive a shortcut before its overdue timer fires.
function focusBlocked() {
  if (!rvTimed?.step || !rvCur) return false;
  syncFocus();
  return rvTimed.state.phase !== 'running';
}

$('#queue-focus').onclick = () => {
  if (!$('#queue-focus').disabled && rvPlan) return openFocusSession();
};
$('#focus-preset').onclick = () => {
  if (!rvTimed?.preview) return;
  focusPreset = (focusPreset + 1) % focusTools.presets.length;
  renderFocusPreview();
};
$('#focus-start').onclick = () => openFocusSession(true);
$('#focus-toggle').onclick = () => {
  if (!rvBusy && rvTimed?.step && rvCur) syncFocus(rvTimed.state.phase === 'running' ? 'pause' : 'resume');
};

$('#queue-prev').onclick = () => renderQueuePage(rvPage - 1);
$('#queue-next').onclick = () => renderQueuePage(rvPage + 1);
$('#queue-start').onclick = () => startQueueRound(false);
$('#queue-overdue').onclick = () => {
  if (!rvPlan || $('#queue-overdue').disabled) return;
  return openReview({ today: true, overdue: true, tag: rvTag, returnToStats: rvReturnToStats });
};
$('#queue-dictation').onclick = () => startQueueRound(true);
$('#rv-refresh').onclick = () => rvTimed ? openFocusSession() : $('#rv-queue').onclick();
$('#rv-queue').onclick = () => openReview({
  today: true, tag: rvTag, returnToStats: rvReturnToStats,
});

function beginReviewRead(status) {
  $('#rv-card').hidden = rvActions.hidden = $('#rv-done').hidden = true;
  $('#rv-practice-note').hidden = $('#rv-options').hidden = true;
  $('#rv-progress').textContent = $('#rv-stats').textContent = '';
  $('#rv-bar').firstElementChild.style.width = '0%';
  reviewBusy(true);
  reviewStatus(status);
  $('#rv-quit').focus();
}

async function openReview({ tag = null, today = tag !== null, start = false, focus = null, training = false, dictation = training,
  deck = null, weak = false, overdue = false, returnToStats = weak } = {}) {
  clearReview();
  rvDeck = deck;
  rvTag = tag;
  rvWeak = weak;
  rvOverdue = overdue;
  rvReturnToStats = returnToStats;
  $('#rv-tag').hidden = !deck && tag === null;
  $('#rv-tag').textContent = deck ? deck.name : tag === null ? '' : tagLabel(tag);
  $('#rv-export-tag').hidden = tag === null;
  rvToday = today;
  rvFocus = focus;
  rvTraining = training ? {} : null;
  rvDictation = dictation;
  rvStartRequested = start;
  const session = rvSession, midnight = reviewMidnight();
  showView('review');
  setReviewTitle(dictation ? 'dictationReview' : focus?.review ?? (today ? 'queueTitle' : 'echo'));
  $('#rv-queue').hidden = true;
  $('#rv-mode').hidden = dictation || today || !!focus?.cause;
  $('#rv-stats').hidden = $('#rv-bar').hidden = today;
  $('#rv-mode').textContent = echoModeLabel(nextEchoMode(rvMode));
  beginReviewRead('reviewLoading');
  let data, batch;
  try {
    const before = overdue && localMidnight();
    data = focus?.cause ? await invoke(focus.round, { words: focus.words })
      : training ? await invoke('dictation_training_round')
      : deck || today || weak ? await readQueue() : await invoke(focus?.round ?? 'echo_round');
    if (session !== rvSession) return;
    if (focus?.cause) {
      const { checks, round } = data;
      const requested = new Set(focus.words);
      if (!Array.isArray(round?.cards) || !Array.isArray(checks) || checks.length !== round.cards.length ||
          !round.progress || !round.cards.every((card, i) => card.word === checks[i]?.word &&
            requested.delete(card.word.toLowerCase()) && Array.isArray(card.sightings))) throw 'reviewLoadFailed';
      focus.checks = checks;
      data = round;
    }
    if (training && !validTrainingRound(data)) throw 'reviewLoadFailed';
    if (overdue) {
      batch = await overdueRound(data, before);
      if (session !== rvSession) return;
      if (before !== localMidnight()) return openReview({ today, overdue, tag, returnToStats });
    }
  } catch (err) {
    if (session === rvSession) {
      if (deck && err === 'deckChanged') reviewStatus('deckSessionChanged');
      else reviewStatus(overdue && isStaleReview(err) ? err : 'reviewLoadFailed', true);
    }
    return;
  }
  reviewBusy(false);
  if (deck) {
    rvDeckChecks = data.checks;
    return startRound(data.round, midnight);
  }
  if (training) {
    rvTraining.check = data.check;
    return startRound(data.round, midnight);
  }
  if (overdue) {
    if (batch) return startRound(batch, midnight);
    // The last overdue card may have been graded since the list was shown.
    rvOverdue = rvStartRequested = false;
  }
  if (focus && !data.cards.length && !limitedRound(data.plan)) return focus.cause ? mistakes.open() : openFocusBook(focus);
  if (weak) {
    // A stale Stats entry gets an empty state. An exhausted continuation is complete.
    if (start && !data.ready_count) return leaveReview();
    startRound(data.round, reviewMidnight(data.as_of * 1000));
  } else if (!today) {
    startRound(data, midnight);
  } else if (rvStartRequested && data.round.cards.length) {
    startQueueRound(dictation, data);
  } else {
    rvDictation = false;
    setReviewTitle('queueTitle');
    reviewStatus();
    showQueue(data);
  }
}

// Round position includes practice. Daily progress comes only from saved snapshots.
function renderDailyGoal() {
  const { today_reviewed: done, daily_goal: goal } = rvEcho;
  const reached = done >= goal;
  const stats = reviewStats();
  if (rvPlan) $('#rv-progress').textContent = stats;
  else {
    $('#rv-stats').textContent = stats;
    $('#rv-stats').setAttribute('aria-label', stats + ' · ' + msg('progressTip'));
  }
  const meter = $('#rv-goal-meter');
  meter.max = goal;
  meter.value = Math.min(done, goal);
  meter.setAttribute('aria-valuetext', stats);
  $('#rv-daily').hidden = false;
  $('#rv-daily').classList.toggle('reached', reached);
  const left = $('#rv-goal-left'), met = $('#rv-goal-met');
  left.hidden = reached;
  left.textContent = reached ? '' : msg('reviewGoalLeft', { left: goal - done });
  // Only change the live region at the threshold, never on each extra card.
  const notice = reached ? msg('reviewGoalMet') : '';
  if (met.textContent !== notice) met.textContent = notice;
}

function refreshReviewProgress(stats) {
  rvEcho = stats;
  if (rvPlan) rvPlan.round.progress = stats;
  renderDailyGoal();
  if (!rvPlan && !rvCur) reviewSummary();
}

// Each snapshot expires at the UTC midnight following its request. A late
// reply needs a fresh read immediately, without replaying a grade or goal save.
function scheduleReviewDay(midnight) {
  clearTimeout(rvDayRefresh?.timer);
  // An expired write can leave rvEcho unchanged. Invalidate older reads
  // by the scheduled refresh itself, even when the snapshot is identical.
  const job = { timer: setTimeout(refresh, Math.max(0, midnight - Date.now())) };
  rvDayRefresh = job;
  async function refresh() {
    if (rvDayRefresh !== job) return;
    // Only an empty, capped round can be replaced without losing a prompt,
    // an open goal draft or a completed round's undo and receipt.
    if (!rvQueue.length && limitedRound(rvRoundPlan) && !rvBusy && !rvGoal.open) {
      return reloadReview();
    }
    const next = reviewMidnight();
    let stats;
    try {
      stats = await invoke('echo_stats');
    } catch {
      if (rvDayRefresh === job) job.timer = setTimeout(refresh, 60000);
      return;
    }
    if (rvDayRefresh !== job) return;
    refreshReviewProgress(stats);
    scheduleReviewDay(next);
    // UTC date filters also roll over when there are no tag plans.
    if (!rvTimed && (rvDeck || rvRoundPlan) && rvReceipt && !rvCur && !rvPractice && !rvBusy) {
      return refreshScopedRemaining();
    }
  }
}

function reviewStats() {
  return msg('reviewStats', { done: rvEcho.today_reviewed, goal: rvEcho.daily_goal, streak: rvEcho.current_streak });
}
function renderRvTop() {
  const n = rvQueue.length;
  const current = rvTimed && !rvCur ? rvIndex : Math.min(rvIndex + 1, n);
  $('#rv-progress').textContent = !n ? '' : rvWeak
    ? msg('weakReviewProgress', { current, total: n }) : `${current} / ${n}`;
  const pct = n ? Math.round(rvIndex * 100 / n) : 0;
  $('#rv-bar').firstElementChild.style.width = `${rvIndex >= n && n ? 100 : pct}%`;
  renderDailyGoal();
}

function dictationClues(card) {
  const lines = String(card.definition || '').split('\n').map(line => line.trim()).filter(Boolean);
  if (!lines.length) return '';
  const word = String(card.word || '').trim();
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const first = lines.shift();
  const rest = escaped && new RegExp(`^${escaped}(?:\\b|\\s|[/·—–:-])`, 'i').test(first)
    ? first.slice(word.length).replace(/^[\s/·—–:-]+/, '').trim()
    : first.toLowerCase() === word.toLowerCase() ? '' : first;
  if (rest) lines.unshift(rest);
  return lines.join('\n');
}

function renderDictationPrompt() {
  const note = $('#rv-training-note');
  const item = rvTraining?.check?.items[rvIndex];
  note.hidden = !item;
  if (item) {
    note.classList.toggle('high-risk', item.high_risk);
    note.textContent = (item.high_risk ? msg('trainingHighRisk') + ' · ' : '')
      + msg('trainingEvidence', { wrong: item.wrong, skipped: item.skipped }) + ' · ' + msg('trainingDraft');
  }
  $('#rv-dictation-gloss').textContent = rvCur.gloss || msg('meaning');
  $('#rv-dictation-clues').textContent = dictationClues(rvCur);
  $('#rv-where').textContent = msg('lookedUp', { when: ago(rvCur.added), count: rvCur.encounters });
  $('#rv-nav').hidden = true;
  $('#rv-prompt').hidden = true;
}

// 只重画题干：翻页遇见记录时不动答案区（揭晓后换句也保持揭晓状态）
$('#cause-play').onclick = () => {
  if (rvFocus?.cause !== 'listening' || !rvCur) return;
  const card = rvCur;
  speech.start(card.word, { channel: 'cause', targetLang: 'en', onFinish: reason => {
    if (reason === 'failed' && card === rvCur) reviewStatus('speechFailed');
  } });
};

function renderPrompt() {
  const prompt = $('#rv-prompt');
  $('#rv-quiz').hidden = !rvCur.reading_quiz;
  prompt.classList.toggle('dictation-hidden', rvDictation);
  if (rvDictation) return renderDictationPrompt();
  prompt.textContent = '';
  const nav = $('#rv-nav');
  const kind = rvFocus?.cause;
  if (kind === 'listening' || kind === 'meaning' || (kind === 'context' && !rvSights.length)) {
    if (kind !== 'listening') prompt.append(elem('b', '', rvCur.word));
    prompt.append(elem('span', 'hint', msg(kind === 'listening' ? 'causeListenHint'
      : kind === 'context' ? 'causeNoContext' : 'meaning')));
    $('#rv-where').textContent = msg('causeTitle');
    nav.hidden = true;
    return;
  }
  if (rvMode === 'recall' && !kind) {
    // 看释义想词：题干是释义，答案是词
    const mean = document.createElement('span');
    mean.className = 'meaning';
    mean.textContent = rvCur.gloss || rvCur.definition.split('\n').slice(1).join(' ').slice(0, 90) || rvCur.word;
    const hint = document.createElement('span');
    hint.className = 'hint';
    hint.textContent = msg('whichWord');
    prompt.append(mean, hint);
    $('#rv-where').textContent = msg('lookedUp', { when: ago(rvCur.added), count: rvCur.encounters });
    nav.hidden = true;
    return;
  }
  const s = rvSights[rvSightIdx];
  const parts = s?.parts;
  if (parts) {
    const blank = document.createElement('span');
    blank.className = 'blank' + (rvRevealed ? ' filled' : '');
    blank.textContent = rvRevealed ? parts[1] : '…';
    const hint = document.createElement('span');
    hint.className = 'hint';
    hint.textContent = msg('hint', { text: rvCur.gloss || msg('missingWord') });
    prompt.append(parts[0], blank, parts[2], hint);
    $('#rv-where').textContent = msg('sighting', { when: ago(s.ts), app: s.app || msg('onScreen'), count: rvCur.encounters });
    nav.hidden = rvSights.length < 2;
    $('#rv-pos').textContent = `${rvSightIdx + 1}/${rvSights.length}`;
  } else {
    // 没有可挖空的句子：看词想意思
    prompt.append(elem('b', '', rvCur.word), elem('span', 'hint', msg('meaning')));
    $('#rv-where').textContent = msg('lookedUp', { when: ago(rvCur.added), count: rvCur.encounters });
    nav.hidden = true;
  }
}

function reviewSummary() {
  const done = $('#rv-done');
  const n = rvQueue.length;
  const miss = rvMissed.length;
  const big = elem('p', 'big');
  const sub = elem('p', 'sub');
  let title;
  if (rvTimed?.state?.phase === 'finished') {
    const { active, breaks } = rvTimed.state;
    const saved = rvAnswers.length, left = n - saved;
    title = msg(left ? 'focusEnded' : 'focusComplete');
    big.textContent = saved + ' / ' + n;
    sub.append(msg('focusResult', { time: formatReviewDuration(active), breaks, left }),
      document.createElement('br'), msg('reviewTotals', { ok: saved - miss, miss }),
      document.createElement('br'), reviewStats());
  } else if (!n && limitedRound(rvRoundPlan)) {
    title = msg('planNoneLeft');
    big.textContent = '0';
    sub.append(reviewStats());
  } else if (!n && rvDeck) {
    title = msg('deckNone');
    big.textContent = '0';
    sub.append(reviewStats());
  } else if (!n && rvTraining) {
    title = msg('trainingEmpty');
    big.textContent = '0';
    sub.append(reviewStats());
  } else if (rvFocus?.cause) {
    const attempts = rvAnswers.filter(a => !a.skipped).length;
    const improved = rvAnswers.filter(a => a.correct).length;
    title = msg('causeGains', { improved, attempts });
    big.textContent = String(improved);
    sub.append(msg(rvFocus.review), document.createElement('br'), reviewStats());
  } else if (rvDictation) {
    title = msg(rvTraining ? 'trainingSaved' : 'dictationDone');
    big.textContent = String(n);
    sub.append(msg('dictationSummary', {
      correct: rvDictationCorrect, wrong: rvDictationWrong, skipped: rvDictationSkipped,
    }), document.createElement('br'), reviewStats());
    if (rvTraining?.receipt) {
      const { rescheduled, preserved, remaining } = rvTraining.receipt;
      sub.append(document.createElement('br'), msg('trainingResult', {
        changed: rescheduled, kept: preserved, left: remaining,
      }));
    }
  } else if (rvFocus) {
    const repeat = rvFocus === REPEAT_BOOK, stubborn = rvFocus === STUBBORN_BOOK || rvFocus === LEECH_BOOK;
    title = msg(repeat ? 'repeatReviewDone' : stubborn ? 'stubbornReviewDone' : 'wrongReviewDone');
    big.textContent = String(n);
    sub.append(msg(repeat ? 'repeatReviewSummary' : stubborn ? 'stubbornReviewSummary' : 'wrongReviewSummary', { count: n }),
      document.createElement('br'), reviewStats());
  } else if (rvPractice) {
    title = msg('practiceDone');
    big.textContent = String(n);
    sub.append(msg('practiceSummary', { count: n }), document.createElement('br'), reviewStats());
  } else if (n) {
    title = msg('reviewDone');
    big.append(String(Math.round((n - miss) * 100 / n)), elem('small', '', '%'));
    sub.append(msg('reviewTotals', { ok: n - miss, miss }), document.createElement('br'), reviewStats());
  } else {
    title = msg(rvWeak ? 'weakReviewNoneDue' : 'nothingDue');
    big.textContent = '0';
    sub.append(msg('reviewSchedule'), document.createElement('br'), msg('reviewReal'));
  }
  done.replaceChildren(big, elem('p', '', title), sub);
  const practice = $('#rv-practice'), more = $('#rv-more');
  practice.hidden = !!rvDeck || !!rvTimed || rvOverdue || rvWeak || rvDictation || !!rvFocus || rvPractice || !miss;
  practice.textContent = msg('practiceMissed', { count: miss });
  const due = hasScopedQueue() || rvRoundPlan ? rvScopedRemaining : rvEcho.due_count;
  more.hidden = rvTimed ? rvAnswers.length === n : rvDictation || !!rvFocus || !due;
  more.textContent = rvTimed ? msg('focusTitle') : msg('reviewMore', { count: due || 0 });
  if (rvTraining) {
    more.hidden = !rvTraining.receipt?.remaining;
    more.textContent = msg('trainingMore');
  }
  $('#rv-options').hidden = practice.hidden && more.hidden;
}

function formatReviewDuration(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  if (total >= 3600) return msg('reviewReceiptHours', { hours: Math.floor(total / 3600), minutes: Math.floor(total % 3600 / 60) });
  if (total >= 60) return msg('reviewReceiptMinutes', { minutes: Math.floor(total / 60), seconds: total % 60 });
  return msg('reviewReceiptSeconds', { count: total });
}

function signedReceiptDelta(value) {
  return value > 0 ? '+' + value : String(value);
}

function signedReceiptDuration(ms) {
  return (ms > 0 ? '+' : ms < 0 ? '-' : '') + formatReviewDuration(Math.abs(ms));
}

function receiptCompareItems(delta) {
  return [
    msg('reviewReceiptDeltaQuestions', { delta: signedReceiptDelta(delta.questions) }),
    msg('reviewReceiptDeltaRate', { delta: signedReceiptDelta(delta.correctPercent) }),
    msg('reviewReceiptDeltaDuration', { delta: signedReceiptDuration(delta.durationMs) }),
    msg('reviewReceiptDeltaStreak', { delta: signedReceiptDelta(delta.bestStreak) }),
    msg('reviewReceiptDeltaStubborn', { delta: signedReceiptDelta(delta.stubbornConquered) }),
  ];
}

function receiptMarkdown(summary) {
  return reviewReceiptTools.markdown(summary, {
    title: msg('reviewReceiptTitle'),
    questions: msg('reviewReceiptQuestions'),
    completed: msg('reviewReceiptCompleted'),
    again: msg('again'), hard: msg('hard'), good: msg('good'), easy: msg('easy'),
    correctRate: msg('reviewReceiptCorrectRate'),
    duration: msg('reviewReceiptDuration'),
    durationValue: formatReviewDuration(summary.durationMs),
    bestStreak: msg('reviewReceiptBestStreak'),
    stubbornConquered: msg('reviewReceiptStubborn'),
    compare: msg('reviewReceiptCompare'),
    compareItems: summary.delta ? receiptCompareItems(summary.delta) : [],
  });
}

function renderReviewReceipt(summary) {
  const receipt = $('#rv-receipt');
  if (!receipt) return;
  receipt.hidden = !summary;
  if (!summary) {
    $('#rv-receipt-copy-status').textContent = '';
    $('#rv-receipt-compare').hidden = true;
    return;
  }
  $('#rv-receipt-questions').textContent = String(summary.questions);
  $('#rv-receipt-completed').textContent = String(summary.completed);
  for (const [grade, count] of Object.entries(summary.grades)) {
    $('#rv-receipt-' + grade).textContent = String(count);
  }
  $('#rv-receipt-correct-rate').textContent = summary.correctPercent + '%';
  $('#rv-receipt-duration').textContent = formatReviewDuration(summary.durationMs);
  $('#rv-receipt-best-streak').textContent = String(summary.bestStreak);
  $('#rv-receipt-stubborn').textContent = String(summary.stubbornConquered);
  const compare = $('#rv-receipt-compare');
  compare.hidden = !summary.delta;
  const items = $('#rv-receipt-compare-items');
  items.replaceChildren(...(summary.delta ? receiptCompareItems(summary.delta).map(text => elem('li', '', text)) : []));
  $('#rv-receipt-copy-status').textContent = '';
}

function finishReviewReceipt() {
  if (rvPractice || !rvQueue.length || rvAnswers.length !== rvQueue.length) return;
  const summary = reviewReceiptTools.buildReviewSummary({
    answers: rvAnswers, complete: true, startedAt: rvStartedAt,
    endedAt: rvTimed ? rvStartedAt + rvTimed.state.active : performance.now(), previous: rvLastReceipt,
  });
  if (!summary) return;
  rvLastReceipt = rvReceipt = summary;
  renderReviewReceipt(summary);
}

function recordReviewAnswer(grade, position = null) {
  if (rvPractice || !rvCur) return;
  if (grade) {
    const event = mistakes.answer(rvCur.word, grade !== 'again', rvFocus?.cause);
    if (rvUndo) rvUndo.mistake = event;
  } else mistakes.clear();
  rvAnswers.push({
    grade,
    position,
    correct: !!grade && grade !== 'again',
    skipped: !grade,
    stubborn: rvCur.stubborn === true || rvFocus === STUBBORN_BOOK || rvFocus === LEECH_BOOK,
  });
}

async function refreshScopedRemaining() {
  if (rvTraining || rvFocus?.cause) return; // Neither round offers ordinary queue continuation.
  const session = rvSession, before = rvOverdue && localMidnight(), receipt = rvReceipt;
  const request = ++rvRefreshId;
  const current = () => session === rvSession && !rvCur && receipt === rvReceipt && request === rvRefreshId;
  // Grade replies count the whole book. Only a fresh scoped read can enable Continue.
  try {
    const direct = !rvToday && !rvWeak && !rvDeck;
    const refreshed = direct ? { round: await invoke(rvFocus?.round ?? 'echo_round') } : await readQueue();
    if (!current()) return;
    if (rvOverdue && before !== localMidnight()) return refreshScopedRemaining();
    renderRoundPlan(refreshed.round.plan);
    rvScopedRemaining = rvOverdue ? playableOverdue(refreshed, before).length
      : rvRoundPlan?.eligible ?? refreshed.ready_count;
    if (rvOverdue) {
      const now = Date.now();
      rvLocalTimer = setTimeout(() => {
        if (current()) return refreshScopedRemaining();
      }, localMidnight(now, true) * 1000 - now);
    }
  } catch (err) {
    if (current()) {
      if (rvDeck && err === 'deckChanged') reviewStatus('deckSessionChanged');
      else reviewStatus('reviewLoadFailed', true);
    }
    return;
  }
  if (rvReturnToStats && rvScopedRemaining === 0 && !rvUndo) return leaveReview();
  reviewSummary();
}

function nextCard(endFocus = false) {
  const done = $('#rv-done');
  rvRevealed = false;
  rvCur = endFocus ? null : rvQueue[rvIndex];
  if (speech.channel === 'cause') speech.stop();
  $('#cause-play').hidden = !rvCur || rvFocus?.cause !== 'listening';
  if (rvTimed && !rvCur) syncFocus('finish');
  renderRvTop();
  renderUndoButton();
  $('#rv-card').hidden = rvActions.hidden = !rvCur;
  $('#rv-practice-note').hidden = !rvPractice || !rvCur;
  $('#rv-advance').hidden = $('#rv-grades').hidden = $('#rv-answer').hidden = true;
  $('#rv-show').hidden = rvDictation;
  $('#rv-dictation').hidden = !rvDictation || !rvCur;
  $('#rv-dictation-check').hidden = !rvDictation || !rvCur;
  $('#rv-dictation-skip').hidden = !rvDictation || !rvCur;
  $('#rv-prompt').hidden = rvDictation;
  $('#rv-prompt').classList.toggle('dictation-hidden', rvDictation);
  const input = $('#rv-dictation-input');
  input.value = '';
  input.disabled = false;
  done.hidden = !!rvCur;
  if (!rvCur) {
    rvSights = [];
    reviewSummary();
    finishReviewReceipt();
    if (!rvTimed && (hasScopedQueue() || rvRoundPlan) && rvQueue.length && !rvPractice) refreshScopedRemaining();
    done.focus();
    return;
  }
  $('#rv-options').hidden = true;
  rvSights = rvCur.sightings.map(s => ({ ...s, parts: clozeOf(s.sentence, rvCur.word) })).filter(s => s.parts);
  rvSightIdx = Math.max(0, rvSights.length - 1);
  $('#rv-card').scrollTop = 0;
  renderPrompt();
  if (rvTimed) {
    syncFocus(rvTimed.state?.phase === 'finished' ? 'undo' : 'tick');
    if (rvTimed.state.phase !== 'running') return $('#focus-toggle').focus();
  }
  (rvDictation ? input : $('#cause-play').hidden ? $('#rv-show') : $('#cause-play')).focus();
}

// 翻遇见记录：cloze 模式、多句时可用（←/→ 同效）
function cycleSight(d) {
  if ((rvMode !== 'cloze' && rvFocus?.cause !== 'context') || rvSights.length < 2) return;
  rvSightIdx = (rvSightIdx + d + rvSights.length) % rvSights.length;
  renderPrompt();
}

function renderGradeIntervals() {
  for (const b of rvGrades) {
    b.querySelector('small').textContent = rvCur.repeat?.early
      ? msg('repeatUnchanged') : formatIntervalDays(rvCur.preview[b.dataset.grade]);
  }
}

function reveal() {
  if (rvDictation || !rvCur || rvRevealed || focusBlocked()) return;
  rvRevealed = true;
  const blank = $('#rv-prompt').querySelector('.blank');
  if (blank) {
    blank.textContent = rvSights[rvSightIdx].parts[1];
    blank.classList.add('filled');
  }
  $('#rv-word').textContent = rvCur.word;
  $('#rv-gloss').textContent = rvCur.gloss;
  $('#rv-def').textContent = rvCur.definition.split('\n').slice(1).join('\n').trim();
  $('#rv-answer').hidden = false;
  $('#rv-show').hidden = true;
  if (rvPractice) {
    const advance = $('#rv-advance');
    advance.textContent = msg(rvIndex + 1 === rvQueue.length ? 'practiceFinish' : 'practiceNext');
    advance.hidden = false;
    advance.focus();
    return;
  }
  renderGradeIntervals();
  $('#rv-grades').hidden = false;
  $('#rv-answer').focus();
}

function isStaleReview(err) {
  return err === 'deckCardChanged' || err === 'reviewChanged' || err === 'wrongChanged' || err === 'stubbornChanged' || err === 'repeatChanged'
    || err === 'leechChanged' || err === 'dictationChanged' || err === 'planNewReached' || err === 'planReviewReached';
}

function finishGrade(midnight) {
  rvGrading = false;
  reviewBusy(false);
  scheduleReviewDay(midnight);
  const navigate = rvAfterGrade;
  rvAfterGrade = null;
  return navigate;
}

function renderUndoButton() {
  const button = $('#rv-undo');
  button.hidden = !!rvTraining || rvPractice || !rvQueue.length;
  button.disabled = !rvUndo || rvBusy || rvGoal.open;
  button.textContent = rvUndo ? msg('reviewUndo') : msg('reviewUndoEmpty');
}

function rememberRating(stats) {
  rvUndo = stats?.undo_id ? {
    id: stats.undo_id, word: rvCur.word, index: rvIndex, missed: rvMissed.length,
    plan: rvRoundPlan,
    correct: rvDictationCorrect, wrong: rvDictationWrong, skipped: rvDictationSkipped,
  } : null;
}

function refreshRatingViews() {
  refreshVisibleStats();
  if (curView === 'main') studyPlans.refreshHome();
}

$('#rv-undo').onclick = async () => {
  if (!rvUndo || rvBusy || rvGoal.open || rvPractice || focusBlocked()) return;
  const undo = rvUndo, session = rvSession, midnight = reviewMidnight(), receipt = rvReceipt;
  rvGrading = true;
  reviewBusy(true);
  reviewStatus();
  let stats;
  try {
    stats = await invoke('echo_undo_grade', { word: undo.word, undoId: undo.id });
    refreshRatingViews();
  } catch (err) {
    if (session !== rvSession) return;
    rvAfterGrade = null;
    rvGrading = false;
    if (err === 'reviewUndoStale') {
      rvUndo = null;
      renderUndoButton();
      if (rvTimed) syncFocus('pause');
      reviewStatus('reviewUndoStale', true);
    } else {
      reviewBusy(false);
      reviewStatus('reviewUndoFailed');
      $('#rv-undo').focus();
    }
    return;
  }
  // Leaving the view clears rvReceipt while the native write can still succeed.
  // Invalidate only the exact saved comparison, never a newer round.
  if (receipt && rvLastReceipt === receipt) rvLastReceipt = receipt.previous ?? null;
  mistakes.undo(undo.mistake);
  if (session !== rvSession) return;
  rvEcho = stats;
  rvUndo = null;
  rvIndex = undo.index;
  renderRoundPlan(undo.plan);
  rvMissed.length = undo.missed;
  rvAnswers.length = undo.index;
  rvDictationCorrect = undo.correct;
  rvDictationWrong = undo.wrong;
  rvDictationSkipped = undo.skipped;
  rvScopedRemaining = 0;
  clearTimeout(rvLocalTimer);
  clearDictationFeedback();
  rvReceipt = null;
  renderReviewReceipt(null);
  const navigate = finishGrade(midnight);
  if (navigate) return navigate();
  nextCard();
};

async function grade(g) {
  if (!rvCur || !rvRevealed || rvPractice || rvBusy || focusBlocked()) return;
  const retry = rvFocus?.cause, answeredAt = Date.now();
  const session = rvSession, midnight = reviewMidnight();
  rvGrading = true;
  reviewBusy(true);
  reviewStatus();
  try {
    const args = { word: rvCur.word, grade: g };
    if (rvFocus === REPEAT_BOOK) args.check = rvCur.repeat;
    if (rvFocus === LEECH_BOOK) args.check = rvCur.leech_check;
    if (rvFocus?.cause) args.check = rvFocus.checks[rvIndex];
    if (rvOverdue) args.overdue = { due: rvCur.due, before: localMidnight(), tag: rvTag };
    const stats = rvDeck
      ? await invoke('echo_deck_grade', { ...args, deck: rvDeck, check: rvDeckChecks[rvIndex] })
      : await invoke(rvFocus?.grade ?? 'echo_review_grade', args);
    refreshRatingViews();
    if (session !== rvSession) {
      if (retry) mistakes.recordRetry(args.word, g !== 'again', retry, answeredAt);
      return;
    }
    rememberRating(stats);
    if (Date.now() < midnight) rvEcho = stats;
  } catch (err) {
    if (session !== rvSession) return;
    rvGrading = false;
    rvAfterGrade = null;
    if (isStaleReview(err)) {
      if (rvTimed) syncFocus('pause');
      reviewStatus(err, true);
    } else {
      reviewBusy(false);
      reviewStatus('reviewSaveFailed');
      $(focusBlocked() ? '#focus-toggle' : '#rv-answer').focus();
    }
    return;
  }
  const navigate = finishGrade(midnight);
  if (navigate && !rvTimed && !rvFocus?.cause) return navigate();
  if (g === 'again') rvMissed.push(rvCur);
  recordReviewAnswer(g);
  rvIndex++;
  if (navigate) return navigate();
  nextCard();
}

function normalizedSpelling(value) {
  return String(value ?? '').trim().toLocaleLowerCase();
}

// Keep the last result visible across the automatic advance, including the summary.
function clearDictationFeedback() {
  rvDictationFeedback = null;
  const feedback = $('#rv-dictation-feedback');
  if (feedback.hidden) return;
  feedback.hidden = true;
  feedback.textContent = '';
  feedback.classList.remove('bad', 'good');
}

function renderDictationFeedback() {
  if (!rvDictationFeedback) return;
  const { correct, word } = rvDictationFeedback;
  const feedback = $('#rv-dictation-feedback');
  feedback.hidden = false;
  feedback.classList.toggle('good', correct === true);
  feedback.classList.toggle('bad', correct === false);
  feedback.textContent = word == null ? msg('dictationEmpty')
    : msg(correct ? 'dictationCorrect' : 'dictationIncorrect', { word });
}

// Only the final card sends a session. The user's typed text stays in the input.
function dictationCompletion(outcome, position = null) {
  if (rvFocus?.cause || rvIndex + 1 !== rvQueue.length) return null;
  const answers = rvAnswers.map((answer, i) => ({
    word: rvQueue[i].word, outcome: answer.grade || 'skip', position: answer.position,
  }));
  answers.push({ word: rvCur.word, outcome, position });
  const duration_ms = Math.max(0, Math.round(performance.now() - rvStartedAt));
  return { id: rvDictationId, answers, prior: rvUndo?.id ?? null, duration_ms };
}

function firstSpellingDifference(answer, word) {
  const typed = Array.from(normalizedSpelling(answer)), expected = Array.from(normalizedSpelling(word));
  let i = 0;
  while (i < typed.length && typed[i] === expected[i]) i++;
  return i === typed.length && i === expected.length ? null : i + 1;
}

function validTrainingRound(data) {
  const cards = data?.round?.cards, items = data?.check?.items;
  if (!data?.round?.progress || !Array.isArray(cards) || cards.length > 30 ||
      !Array.isArray(items) || items.length !== cards.length) return false;
  const seen = new Set();
  for (const [i, item] of items.entries()) {
    if (typeof item?.word !== 'string' || !item.word.trim() || seen.has(item.word) ||
        cards[i]?.word !== item.word || typeof item.high_risk !== 'boolean' ||
        ![item.wrong, item.skipped].every(n => Number.isSafeInteger(n) && n >= 0) ||
        item.wrong + item.skipped < 1 || item.wrong + item.skipped > 50) return false;
    seen.add(item.word);
  }
  return true;
}

// Training drafts have no per-card grade receipts. The last answer (even a
// skip) sends the complete set once, without ever sending the typed spelling.
async function answerTraining(outcome, position = null) {
  const dictation = dictationCompletion(outcome, position);
  if (dictation) {
    const session = rvSession, midnight = reviewMidnight();
    rvGrading = true;
    reviewBusy(true);
    reviewStatus();
    try {
      const receipt = await invoke('finish_dictation_training', { check: rvTraining.check, dictation });
      refreshRatingViews();
      if (session !== rvSession) return;
      rvTraining.receipt = receipt;
      rvEcho = receipt.stats;
    } catch (err) {
      if (session !== rvSession) return;
      rvGrading = false;
      rvAfterGrade = null;
      if (isStaleReview(err)) reviewStatus(err, true);
      else {
        reviewBusy(false);
        reviewStatus('trainingSaveFailed');
        $(outcome === 'skip' ? '#rv-dictation-skip' : '#rv-dictation-input').focus();
      }
      return;
    }
    const navigate = finishGrade(midnight);
    if (navigate) return navigate();
  }
  if (outcome === 'skip') {
    clearDictationFeedback();
    rvDictationSkipped++;
  } else {
    const correct = outcome === 'good';
    rvDictationFeedback = { correct, word: rvCur.word };
    renderDictationFeedback();
    if (correct) rvDictationCorrect++;
    else rvDictationWrong++;
  }
  recordReviewAnswer(outcome === 'skip' ? null : outcome, position);
  rvIndex++;
  nextCard();
}

async function checkDictation() {
  if (!rvDictation || !rvCur || rvBusy) return;
  const input = $('#rv-dictation-input');
  const answer = input.value.trim();
  if (!answer) {
    rvDictationFeedback = {};
    renderDictationFeedback();
    input.focus();
    return;
  }
  const position = firstSpellingDifference(answer, rvCur.word);
  const correct = position === null;
  const gradeId = correct ? 'good' : 'again';
  if (rvTraining) return answerTraining(gradeId, position);
  const retry = rvFocus?.cause, answeredAt = Date.now();
  rvDictationFeedback = { correct, word: rvCur.word };
  renderDictationFeedback();
  input.disabled = true;
  const session = rvSession, midnight = reviewMidnight();
  rvGrading = true;
  reviewBusy(true);
  reviewStatus();
  try {
    const args = { word: rvCur.word, grade: gradeId };
    if (rvFocus?.cause) args.check = rvFocus.checks[rvIndex];
    const completion = dictationCompletion(gradeId, position);
    if (completion) args.dictation = completion;
    const stats = await invoke(rvFocus?.grade ?? 'echo_review_grade', args);
    refreshRatingViews();
    if (session !== rvSession) {
      if (retry) mistakes.recordRetry(args.word, correct, retry, answeredAt);
      return;
    }
    rememberRating(stats);
    if (Date.now() < midnight) rvEcho = stats;
  } catch (err) {
    if (session !== rvSession) return;
    rvGrading = false;
    rvAfterGrade = null;
    input.disabled = false;
    reviewBusy(false);
    if (isStaleReview(err)) reviewStatus(err, true);
    else {
      reviewStatus('dictationGradeSaveFailed');
      input.focus();
    }
    return;
  }
  const navigate = finishGrade(midnight);
  if (navigate && !rvFocus?.cause) return navigate();
  if (correct) rvDictationCorrect++;
  else rvDictationWrong++;
  recordReviewAnswer(gradeId, position);
  rvIndex++;
  if (navigate) return navigate();
  nextCard();
}

async function skipDictation() {
  if (!rvDictation || !rvCur || rvBusy) return;
  if (rvTraining) return answerTraining('skip');
  const dictation = dictationCompletion('skip');
  if (dictation) {
    const session = rvSession, midnight = reviewMidnight();
    rvGrading = true;
    reviewBusy(true);
    reviewStatus();
    try {
      await invoke('finish_skipped_dictation', { dictation });
      achievements.refresh();
    } catch (err) {
      if (session !== rvSession) return;
      rvGrading = false;
      rvAfterGrade = null;
      if (isStaleReview(err)) reviewStatus(err, true);
      else {
        reviewBusy(false);
        reviewStatus('dictationHistorySaveFailed');
        $('#rv-dictation-skip').focus();
      }
      return;
    }
    if (session !== rvSession) return;
    const navigate = finishGrade(midnight);
    if (navigate) return navigate();
  }
  clearDictationFeedback();
  rvDictationSkipped++;
  recordReviewAnswer(null);
  rvIndex++;
  nextCard();
}

const reloadReview = () => rvTimed ? openFocusSession() : openReview({
  deck: rvDeck,
  today: rvToday, tag: rvTag, weak: rvWeak, overdue: rvOverdue, focus: rvFocus, dictation: rvDictation, training: !!rvTraining,
  start: rvStartRequested || (rvWeak && rvIndex > 0),
  returnToStats: rvReturnToStats,
});
$('#rv-reload').onclick = reloadReview;
$('#rv-more').onclick = () => rvTimed ? openFocusSession() : openReview({
  deck: rvDeck,
  today: rvToday, tag: rvTag, weak: rvWeak, overdue: rvOverdue, start: true, returnToStats: rvReturnToStats, training: !!rvTraining,
});
$('#rv-practice').onclick = () => {
  if (rvDeck || rvTimed || rvOverdue || rvWeak || rvPractice || rvCur || !rvMissed.length || rvBusy) return;
  rvPractice = true;
  rvUndo = null;
  rvQueue = rvMissed;
  rvIndex = 0;
  reviewStatus();
  nextCard();
};
$('#rv-advance').onclick = () => {
  if (!rvPractice || !rvCur || !rvRevealed) return;
  rvIndex++;
  nextCard();
};
$('#rv-show').onclick = reveal;
$('#rv-dictation-check').onclick = checkDictation;
$('#rv-dictation-skip').onclick = skipDictation;
$('#rv-dictation-input').oninput = clearDictationFeedback;
$('#rv-dictation-input').onkeydown = e => {
  if (e.key === 'Enter') {
    e.preventDefault();
    if (!e.repeat) checkDictation();
  }
};
$('#rv-prev').onclick = () => cycleSight(-1);
$('#rv-next').onclick = () => cycleSight(1);
$('#rv-mode').onclick = () => {
  rvMode = nextEchoMode(rvMode);
  $('#rv-mode').textContent = echoModeLabel(nextEchoMode(rvMode));
  if (rvCur) renderPrompt();
};
async function saveGoal(goal) {
  if (rvBusy) return;
  const session = rvSession, midnight = reviewMidnight();
  const editing = rvGoal.open;
  reviewBusy(true);
  // A failed batch check still needs its own Reload action after a goal change.
  rvGoal.showError();
  if (!rvPlan && $('#rv-reload').hidden) reviewStatus();
  let stats;
  try {
    stats = await invoke('echo_set_goal', { goal });
    achievements.refresh();
  } catch {
    if (session !== rvSession) return;
    reviewBusy(false);
    if (editing || !$('#rv-reload').hidden) rvGoal.showError(msg('reviewGoalFailed'));
    else reviewStatus('reviewGoalFailed');
    return;
  }
  if (session !== rvSession) return;
  reviewBusy(false);
  // A newer midnight read may already have reset the counters.
  if (Date.now() >= midnight) stats = { ...rvEcho, daily_goal: stats.daily_goal };
  refreshReviewProgress(stats);
  if (!rvPlan) scheduleReviewDay(midnight);
  if (editing) rvGoal.toggle(false);
}

$('#rv-stats').onclick = () => {
  if (rvBusy || rvGoal.open) return;
  const i = GOAL_STEPS.indexOf(rvEcho.daily_goal);
  return saveGoal(GOAL_STEPS[(i + 1) % GOAL_STEPS.length]);
};
rvGrades.forEach((b) => (b.onclick = () => grade(b.dataset.grade)));
function leaveReview() {
  if (rvFocus?.cause) return mistakes.open();
  if (rvTraining || rvWeak || rvTag !== null) return openStats(rvTag);
  return rvFocus ? openFocusBook(rvFocus) : openLexicon();
}
$('#rv-export-tag').onclick = () => {
  if (rvTag !== null) return exportTagTsv(rvTag, $('#rv-export-tag'), true);
};
$('#rv-receipt-copy').onclick = async () => {
  const summary = rvReceipt;
  if (!summary) return;
  const request = ++rvReceiptCopyRequest;
  const status = $('#rv-receipt-copy-status');
  status.textContent = '';
  let feedback;
  try {
    await invoke('copy', { text: receiptMarkdown(summary) });
    feedback = msg('reviewReceiptCopied');
  } catch {
    feedback = msg('reviewReceiptCopyFailed');
  }
  if (request === rvReceiptCopyRequest && summary === rvReceipt) status.textContent = feedback;
};
$('#rv-quit').onclick = () => {
  if (rvTimed && rvCur) {
    if (rvGrading) rvAfterGrade = () => nextCard(true);
    else {
      // A stale write locks the old prompt until reload. Ending must still
      // leave the queue and the fresh preview reachable from the summary.
      if (rvBusy) {
        rvUndo = null;
        reviewBusy(false);
      }
      nextCard(true);
    }
    return;
  }
  if (rvBusy && rvGrading) {
    rvAfterGrade = leaveReview;
    return;
  }
  return leaveReview();
};

// ---------- 遇见周报 v2：连续天数 / 掌握分布 / 来源应用 · 浅深双主题 ----------
let reportData = '', reportTheme = 'dark', weeklyData = null;
let weeklyViewData = null, weeklyReportRequest = 0, weeklyOffset = 0;
const today = todayStr;
const REPORT_THEMES = {
  dark: {
    stops: ['#1A1244', '#3A1550', '#5A1E3C'],
    glow: ['rgba(242,84,45,.38)', 'rgba(120,90,255,.34)'],
    fg: '#fff', sub: 'rgba(255,255,255,.65)', faint: 'rgba(255,255,255,.45)',
    card: 'rgba(255,255,255,.07)', badgeBg: 'rgba(242,84,45,.30)',
    accent: '#FF8A6B', grad: ['#FFB199', '#FF6A3D'],
    mastered: '#3DD68C', learning: '#FF9F6B', fresh: 'rgba(255,255,255,.35)',
  },
  light: {
    stops: ['#FBF7F1', '#F3F1FA', '#FCEEE8'],
    glow: ['rgba(242,84,45,.16)', 'rgba(120,90,255,.14)'],
    fg: '#181A20', sub: 'rgba(16,17,20,.62)', faint: 'rgba(16,17,20,.42)',
    card: 'rgba(255,255,255,.72)', badgeBg: 'rgba(242,84,45,.14)',
    accent: '#F2542D', grad: ['#FF8A5A', '#F2542D'],
    mastered: '#1E9E5A', learning: '#E2722B', fresh: 'rgba(16,17,20,.28)',
  },
};
function wrapText(ctx, text, x, y, maxW, lh, maxLines) {
  let line = '', lines = 0;
  for (const ch of text) {
    if (ctx.measureText(line + ch).width > maxW) {
      if (++lines >= maxLines) { ctx.fillText(line.slice(0, -1) + '…', x, y); return y + lh; }
      ctx.fillText(line, x, y); y += lh; line = ch;
    } else line += ch;
  }
  ctx.fillText(line, x, y);
  return y + lh;
}
function buildReport(w, themeName) {
  const t = REPORT_THEMES[themeName] || REPORT_THEMES.dark;
  const W = 1080, H = 1440, c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d');
  const font = (wt, s) => `${wt} ${s}px -apple-system, "PingFang SC", sans-serif`;

  const g = x.createLinearGradient(0, 0, W, H);
  t.stops.forEach((col, i) => g.addColorStop(i / (t.stops.length - 1), col));
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  const glow = (cx, cy, r, col) => { const rg = x.createRadialGradient(cx, cy, 0, cx, cy, r); rg.addColorStop(0, col); rg.addColorStop(1, 'transparent'); x.fillStyle = rg; x.fillRect(0, 0, W, H); };
  glow(920, 140, 560, t.glow[0]); glow(100, 1320, 620, t.glow[1]);

  x.fillStyle = t.sub; x.font = font(500, 30); x.fillText(msg('report') + ' · ' + today(), 90, 140);
  x.fillStyle = t.fg; x.font = font(700, 76); x.fillText(msg('weekTitle'), 90, 258, 900);
  const tg = x.createLinearGradient(90, 0, 990, 0); tg.addColorStop(0, t.grad[0]); tg.addColorStop(1, t.grad[1]);
  x.fillStyle = tg; x.fillText(msg('weekWords', { count: w.week_words }), 90, 356, 900);

  // 连续天数徽章
  x.font = font(700, 30);
  const streakTxt = msg('streak', { current: w.current_streak, best: w.best_streak });
  const sw = x.measureText(streakTxt).width;
  x.fillStyle = t.badgeBg;
  x.beginPath(); x.roundRect(90, 392, sw + 64, 50, 25); x.fill();
  x.fillStyle = t.accent; x.fillText(streakTxt, 122, 426);

  x.fillStyle = t.sub; x.font = font(400, 32);
  x.fillText(msg('weekStats', { seen: w.reunions, fresh: w.fresh, reviews: w.reviews_week }), 90, 494, 900);
  const apps = (w.top_apps || []).map((a) => a.app);
  if (apps.length) x.fillText(msg('weekApps', { apps: apps.join(i18n.locale === 'en' ? ', ' : '、') }), 90, 538, 900);

  // 掌握分布条：已掌握 / 学习中 / 新遇见
  let y = 592;
  x.font = font(600, 30); x.fillStyle = t.faint; x.fillText(msg('mastery'), 90, y); y += 18;
  const total = Math.max(1, (w.mastered || 0) + (w.learning || 0) + (w.new || 0));
  const seg = [[w.mastered, t.mastered], [w.learning, t.learning], [w.new, t.fresh]];
  x.save();
  x.beginPath(); x.roundRect(90, y, 900, 24, 12); x.clip();
  let px = 90;
  for (const [n, col] of seg) {
    const wpx = 900 * (n || 0) / total;
    x.fillStyle = col; x.fillRect(px, y, wpx, 24); px += wpx;
  }
  x.restore();
  y += 50;
  x.font = font(500, 26);
  const legend = [
    [msg('mastered') + ' ' + w.mastered, t.mastered],
    [msg('learning') + ' ' + w.learning, t.learning],
    [msg('fresh') + ' ' + w.new, t.fresh],
  ];
  let lx = 90;
  for (const [txt, col] of legend) {
    x.fillStyle = col; x.beginPath(); x.roundRect(lx, y - 18, 16, 16, 8); x.fill();
    x.fillStyle = t.sub; x.fillText(txt, lx + 24, y);
    lx += x.measureText(txt).width + 66;
  }

  y += 76;
  x.font = font(600, 30); x.fillStyle = t.faint; x.fillText(msg('mostSeen'), 90, y); y += 34;
  for (const e of (w.top_words || [])) {
    x.fillStyle = t.card; x.beginPath(); x.roundRect(70, y, 940, 112, 24); x.fill();
    x.fillStyle = t.fg; x.font = font(700, 42); x.fillText(e.word, 106, y + 52);
    const ww = x.measureText(e.word).width;
    x.font = font(400, 27); x.fillStyle = t.sub; x.fillText((e.gloss || '').slice(0, 16), 124 + ww, y + 50);
    const tag = `×${e.encounters}`;
    x.font = font(700, 32); x.fillStyle = t.accent; x.fillText(tag, 970 - x.measureText(tag).width, y + 50);
    if (e.sentence) {
      x.font = font(400, 22); x.fillStyle = t.faint;
      wrapText(x, `“${e.sentence}”${e.app ? '  — ' + e.app : ''}`, 106, y + 88, 860, 28, 1);
    }
    y += 128;
  }
  if (!(w.top_words || []).length) {
    x.font = font(400, 34); x.fillStyle = t.sub; x.fillText(msg('emptyWeek'), 90, y + 60, 900);
  }

  x.fillStyle = themeName === 'light' ? 'rgba(16,17,20,.85)' : 'rgba(255,255,255,.85)';
  x.font = font(700, 34); x.fillText(msg('signature'), 90, H - 110);
  x.fillStyle = t.faint; x.font = font(400, 26);
  x.fillText(msg('motto'), 90, H - 66);
  return c.toDataURL('image/png');
}
function renderReport() {
  if (!weeklyData) return;
  reportData = buildReport(weeklyData, reportTheme);
  $('#report-img').src = reportData;
}

// The date selector and both arrows reuse a single snapshot. Replacing the
// view object also prevents a pending clipboard reply from crossing weeks.
function selectWeeklyPeriod(source, offset) {
  const { entries, now, oldest } = source;
  weeklyOffset = Math.max(0, Math.min(oldest, offset));
  const period = localWeekWindow(now, weeklyOffset);
  const report = buildWeeklyReport(entries, weeklyData.review_events, now, weeklyOffset);
  const spelling = weeklyDictation(weeklyData.dictation_rounds, period);
  const goals = weeklyGoals(report, spelling, weeklyData.daily_goal);
  const next = localWeekWindow(now, weeklyOffset - 1);
  weeklyViewData = { source, report, spelling, goals, next, copying: false };
  $('#report-msg').textContent = '';
  $('#report-image').hidden = !!weeklyOffset || !reportData;
  renderWeeklyReportView();
}

function weeklyText({ report, spelling, goals, next }) {
  const summary = spelling?.error ? msg('weeklySpellingError')
    : spelling?.sessions ? msg('weeklySpellingSummary', spelling) : msg('weeklyNoSpelling');
  const weak = (spelling?.weak || []).map(row => msg('weeklyWeakWord', row));
  if (spelling?.sessions && !weak.length) weak.push(msg('dictationWeakEmpty'));
  const target = msg('weeklyTarget', { start: next.start, end: next.end, daily: goals.daily, total: goals.total });
  const reason = goals.start ? msg('weeklyStart') : goals.low ? msg('weeklyConsolidate') : msg('weeklySteady');
  const focus = goals.focus.length ? msg('weeklyFocus', { words: goals.focus.join(' · ') }) : '';
  const cap = msg('weeklyGoalNote', goals);
  const learnedNote = report.unknown ? msg('weeklyUnclassified', report) : msg('weeklyLearnedNote');
  const periodNote = weeklyOffset ? msg('weeklyHistoryNote') : msg('weeklyReportNote');
  return {
    summary, weak, target, reason, focus, cap, learnedNote, periodNote,
    title: msg('weeklyReportTitle'), period: msg('weeklyReportPeriod'),
    learned: msg('weeklyLearned'),
    newWords: msg('weeklyReportNew'), reviews: msg('weeklyReportReviews'),
    correctRate: msg('weeklyReportCorrectRate'), noRate: msg('weeklyReportRateEmpty'),
    masteredCount: msg('weeklyReportMastered'),
    streak: weeklyOffset ? msg('weeklyPastStreak') : msg('weeklyReportStreak'),
    masteredTitle: weeklyOffset ? msg('weeklyPastMastered') : msg('weeklyReportMasteredTitle'),
    masteredEmpty: msg('weeklyReportMasteredEmpty'),
    sections: [
      { title: msg('weeklySpelling'), lines: [summary, ...weak, ...(spelling?.limited ? [msg('weeklySpellingLimit')] : [])] },
      { title: msg('weeklyGoals'), lines: [target, reason, focus, cap].filter(Boolean) },
    ],
    note: periodNote + ' ' + learnedNote,
  };
}

function renderWeeklyReportView() {
  const view = weeklyViewData;
  if (!view) return;
  const { report, spelling, source } = view;
  const text = weeklyText(view);
  const insufficient = $('#weekly-report-insufficient');
  $('#weekly-report-content').hidden = false;
  const unavailable = msg('weeklyReportRateEmpty');
  $('#weekly-earlier').disabled = weeklyOffset >= source.oldest;
  $('#weekly-later').disabled = $('#weekly-latest').disabled = !weeklyOffset;
  const jump = $('#weekly-jump');
  jump.min = localWeekWindow(source.now, source.oldest).start;
  jump.max = localWeekWindow(source.now).end;
  jump.value = report.end;
  $('#weekly-streak-label').textContent = text.streak;
  $('#weekly-report-mastered-title').textContent = text.masteredTitle;
  $('#weekly-report-note').textContent = text.periodNote;
  $('#weekly-learned').textContent = String(report.learned ?? unavailable);
  $('#weekly-learned-note').textContent = text.learnedNote;
  const quiet = report.dataAvailable && !report.newWords && !report.reviews && !report.masteredCount &&
    !spelling?.sessions && !spelling?.error && !spelling?.limited;
  $('#weekly-quiet').hidden = !quiet;
  $('#weekly-spelling-counts').textContent = text.summary;
  $('#weekly-spelling-counts').classList.toggle('err', !!spelling?.error);
  $('#weekly-weak-list').replaceChildren(...text.weak.map(line => elem('li', '', line)));
  $('#weekly-spelling-limit').hidden = !spelling?.limited;
  $('#weekly-target').textContent = text.target;
  $('#weekly-reason').textContent = text.reason;
  $('#weekly-focus').textContent = text.focus;
  $('#weekly-cap').textContent = text.cap;
  $('#weekly-report-period').textContent = msg('weeklyReportPeriod') + ': ' + report.start + ' – ' + report.end;
  $('#weekly-report-new').textContent = String(report.newWords);
  $('#weekly-report-reviews').textContent = report.dataAvailable ? String(report.reviews) : unavailable;
  $('#weekly-report-rate').textContent = report.correctRate == null
    ? unavailable : Math.round(report.correctRate * 100) + '%';
  $('#weekly-report-no-reviews').hidden = quiet || !report.dataAvailable || report.reviews > 0;
  $('#weekly-report-mastered').textContent = report.dataAvailable || report.masteredCount
    ? String(report.masteredCount) : unavailable;
  $('#weekly-report-streak').textContent = report.dataAvailable ? String(report.currentStreak) : unavailable;
  const list = $('#weekly-report-mastered-list');
  const rows = document.createDocumentFragment();
  for (const entry of report.masteredWords) {
    const row = elem('li');
    row.append(elem('b', '', entry.word));
    const meaning = entry.gloss?.trim() || entry.definition;
    if (meaning) row.append(elem('small', '', ' — ' + meaning));
    rows.append(row);
  }
  list.replaceChildren(rows);
  $('#weekly-report-mastered-empty').hidden = !report.dataAvailable || !!report.masteredWords.length;
  insufficient.hidden = report.dataAvailable;
  if (!report.dataAvailable) insufficient.textContent = msg('weeklyReportNoData');
  $('#weekly-report-copy').disabled = !report.dataAvailable || view.copying;
  $('#weekly-report-copy-status').textContent = view.notice ? view.notice() : '';
}

async function loadWeeklyReport() {
  const request = ++weeklyReportRequest;
  weeklyViewData = weeklyData = null;
  reportData = '';
  showView('report');
  $('#report-image').hidden = true;
  $('#report-msg').textContent = '';
  $('#weekly-report-copy-status').textContent = '';
  $('#weekly-report-loading').hidden = false;
  $('#weekly-report-empty').hidden = true;
  $('#weekly-report-content').hidden = true;
  $('#weekly-report-insufficient').hidden = true;
  $('#weekly-report-copy').disabled = true;
  try {
    const entries = await invoke('lexicon_list');
    if (request !== weeklyReportRequest || curView !== 'report') return;
    const snapshot = await invoke('weekly_stats');
    if (request !== weeklyReportRequest || curView !== 'report') return;
    if (!Array.isArray(entries) || !snapshot || typeof snapshot !== 'object' ||
        (snapshot.review_events != null && !Array.isArray(snapshot.review_events))) throw new Error();
    if (!entries.length && !snapshot.review_events?.length && !snapshot.dictation_rounds?.length) {
      $('#weekly-report-empty').hidden = false;
      return;
    }
    weeklyData = snapshot;
    const now = Date.now();
    selectWeeklyPeriod({ entries, now, oldest: oldestReportingWeek(entries, snapshot, now) }, weeklyOffset);
    // The optional image must not turn a usable text report into a load error.
    try {
      renderReport();
      $('#report-image').hidden = !!weeklyOffset || !reportData;
    } catch (err) {
      if (!weeklyOffset) $('#report-msg').textContent = msg('reportFailed', { error: errorText(err) });
    }
  } catch {
    if (request === weeklyReportRequest && curView === 'report') {
      weeklyViewData = weeklyData = null;
      $('#weekly-report-content').hidden = true;
      $('#weekly-report-insufficient').hidden = false;
      $('#weekly-report-insufficient').textContent = msg('weeklyLoadError');
    }
  } finally {
    if (request === weeklyReportRequest) $('#weekly-report-loading').hidden = true;
  }
}

$('#lex-report').onclick = () => {
  weeklyOffset = 0;
  return loadWeeklyReport();
};
$('#weekly-report-refresh').onclick = loadWeeklyReport;
for (const [id, delta] of [['weekly-earlier', 1], ['weekly-later', -1], ['weekly-latest', 0]]) {
  const button = $('#' + id);
  button.onclick = () => {
    if (weeklyViewData && !button.disabled) selectWeeklyPeriod(weeklyViewData.source, delta ? weeklyOffset + delta : 0);
  };
}
$('#weekly-jump').onchange = () => {
  if (!weeklyViewData) return;
  const { source, report } = weeklyViewData;
  const field = $('#weekly-jump');
  const selected = Date.parse(field.value + 'T12:00:00');
  if (!Number.isFinite(selected) || field.value < field.min || field.value > field.max) {
    field.value = report.end;
    return;
  }
  selectWeeklyPeriod(source, reportingWeek(source.now, selected));
};
$('#weekly-report-copy').onclick = async () => {
  const view = weeklyViewData;
  if (!view?.report.dataAvailable || view.copying) return;
  const button = $('#weekly-report-copy');
  button.disabled = view.copying = true;
  $('#weekly-report-copy-status').textContent = '';
  try {
    await invoke('copy', { text: weeklyReportMarkdown(view.report, weeklyText(view)) });
    view.notice = () => msg('weeklyReportCopied');
  } catch {
    view.notice = () => msg('copyFailed');
  } finally {
    view.copying = false;
    if (view === weeklyViewData) {
      $('#weekly-report-copy-status').textContent = view.notice();
      button.disabled = false;
    }
  }
};
// 浅色 / 深色：立即重绘画布，保存/复制的就是当前配色
$('#report-theme').onclick = () => {
  reportTheme = reportTheme === 'dark' ? 'light' : 'dark';
  setActionLabel($('#report-theme'), reportTheme === 'dark' ? 'light' : 'dark');
  renderReport();
};
$('#report-back').onclick = () => openLexicon();
$('#report-save').onclick = async () => {
  const view = weeklyViewData;
  if (!view || weeklyOffset || !reportData) return;
  try {
    const r = await invoke('save_report', { pngBase64: reportData, date: today() });
    if (view === weeklyViewData) $('#report-msg').textContent = msg(r.copied ? 'imageSaved' : 'imageNotCopied', { path: r.path });
  } catch (err) { if (view === weeklyViewData) $('#report-msg').textContent = errorText(err); }
};
const sayLex = (msg) => { el.lexStats.textContent = msg; };
// The native side holds one validated batch. Only its one-use ID stays in the UI.
let bookRequest = 0, pendingWordId = null, bookWriting = false;
const importHistory = window.GlanceImportHistory({
  $, msg, elem, invoke, locale: () => i18n.locale, busy: () => bookWriting,
  begin: clearBookTransfer, commit: undoWordbookImport,
});
const bookMerge = window.GlanceWordbookMerge({
  $, msg, elem, invoke, locale: () => i18n.locale, busy: () => bookWriting,
  begin: clearBookTransfer, discard: discardWordPreview,
  commit: args => saveImportedWords('apply_wordbook_merge', args, 'mergeSaved', '#lex-merge'),
});
const wordExports = [
  ['#lex-export-json', 'lexicon_export_json'],
  ['#lex-export', 'lexicon_export'],
  ['#lex-export-tsv', 'lexicon_export_tsv'],
];
const ankiOptionInputs = ['#anki-include-examples', '#anki-include-notes', '#anki-include-tags'].map($);
for (const input of ankiOptionInputs) input.checked = true;
function getAnkiExportOptions() {
  return {
    includeExamples: ankiOptionInputs[0].checked,
    includeNotes: ankiOptionInputs[1].checked,
    includeTags: ankiOptionInputs[2].checked,
  };
}
function discardWordPreview(id) {
  if (id != null) invoke('discard_wordbook', { id }).catch(() => {});
}
const pastePanel = $('#paste-panel'), pasteText = $('#paste-text'), pasteCheck = $('#paste-check');
let pastePage = null;
let filePreview = null;
const filePolicy = $('#file-policy');

function validTablePreview({ id, added, skipped, table }) {
  const { format, invalid, invalid_lines: lines, mergeable, samples } = table;
  const count = n => Number.isSafeInteger(n) && n >= 0;
  const line = n => count(n) && n > 1;
  return ['CSV', 'TSV'].includes(format) && [added, skipped, invalid, mergeable].every(count)
    && added + skipped + invalid <= 20000 && mergeable <= skipped
    && (added || mergeable ? count(id) && id > 0 : id == null)
    && Array.isArray(lines) && lines.length === Math.min(invalid, 10) && lines.every(line)
    && Array.isArray(samples) && samples.length === Math.min(added + skipped, 10)
    && samples.every(row => row && line(row.line) && typeof row.word === 'string' && row.word.trim()
      && typeof row.meaning === 'string' && typeof row.duplicate === 'boolean'
      && typeof row.merge === 'boolean' && (!row.merge || row.duplicate));
}

function renderFilePreview() {
  if (!filePreview) return;
  const { added, skipped: duplicates, table } = filePreview;
  const { format, invalid, invalid_lines: lines, samples } = table;
  const merge = filePolicy.value === 'merge';
  const merged = merge ? table.mergeable : 0;
  const total = added + duplicates + invalid;
  $('#word-summary').textContent = msg('fileSummary', {
    format, total, duplicates, invalid, added, merged, skipped: duplicates - merged,
  });
  filePolicy.disabled = !table.mergeable;
  const issues = $('#file-invalid'), list = $('#file-samples'), empty = $('#file-empty');
  issues.hidden = !invalid;
  issues.textContent = invalid ? msg('fileInvalidLines', { lines: lines.join(', ') }) : '';
  list.hidden = !samples.length;
  list.replaceChildren(...samples.map(({ line, word, meaning, duplicate, merge: canMerge }) => {
    const row = elem('div');
    const action = msg(!duplicate ? 'fileRowAdd' : merge && canMerge ? 'fileRowMerge' : 'fileRowSkip', { line });
    row.append(elem('span', '', action), elem('bdi', '', word), elem('span', '', meaning));
    return row;
  }));
  empty.hidden = !!(added || merged);
  empty.textContent = empty.hidden ? '' : msg(!samples.length ? 'fileNoValid'
    : table.mergeable ? 'fileOnlyMerge' : 'fileUnchanged');
  $('#word-apply').textContent = msg('fileConfirm');
  $('#word-apply').disabled = !added && !merged;
}
filePolicy.onchange = renderFilePreview;

function resetWordPreview() {
  discardWordPreview(pendingWordId);
  pendingWordId = null;
  filePreview = null;
  filePolicy.value = 'skip';
  $('#file-results').hidden = true;
  $('#file-samples').replaceChildren();
  $('#file-invalid').textContent = $('#file-empty').textContent = '';
  $('#word-apply').disabled = false;
  $('#word-apply').textContent = msg('wordApply');
  pendingRestore = null;
  el.restoreBar.hidden = true;
  $('#word-preview').hidden = true;
  $('#word-summary').textContent = '';
  $('#word-summary').hidden = false;
  $('#word-apply').setAttribute('aria-describedby', 'word-summary');
  $('#paste-results').hidden = true;
  pastePage = null;
  $('#paste-pages').hidden = true;
  $('#paste-close').hidden = false;
  for (const id of ['#paste-summary', '#paste-samples', '#paste-errors', '#paste-range']) $(id).textContent = '';
  pasteCheck.disabled = false;
  bookMessage('');
  return ++bookRequest;
}
function clearBookTransfer() {
  importHistory.close();
  bookMerge.close();
  pastePanel.hidden = true;
  pasteText.value = '';
  $('#lex-paste').setAttribute('aria-expanded', 'false');
  return resetWordPreview();
}
window.addEventListener('pagehide', clearBookTransfer);
function bookMessage(text, error = false) {
  const node = $('#word-message');
  node.hidden = !text;
  node.classList.toggle('err', error);
  node.textContent = text;
}
function setBookWriting(on) {
  bookWriting = on;
  if (lexBatch) lexExportSelected.disabled = on || lexCopySelected.disabled;
  for (const input of ankiOptionInputs) input.disabled = on;
  for (const id of ['#lex-import', '#lex-paste', '#lex-merge', '#lex-import-history', '#lex-restore', '#lex-book-backup', '#lex-backup', ...wordExports.map(([id]) => id)]) {
    $(id).setAttribute('aria-disabled', String(on));
  }
}
for (const [id, command] of wordExports) {
  const anki = command === 'lexicon_export_tsv';
  $(id).onclick = async () => {
    if (bookWriting) return;
    const request = clearBookTransfer();
    setBookWriting(true);
    bookMessage(msg('wordSaving'));
    try {
      const path = await invoke(command, anki ? { options: getAnkiExportOptions() } : undefined);
      if (request === bookRequest) {
        bookMessage(anki ? msg('ankiSaved', { path }) : msg('exported', { path }));
      }
    } catch (err) {
      if (request !== bookRequest) return;
      if (anki && err === 'empty') bookMessage(msg('ankiEmpty'), true);
      else bookMessage(err === 'limit' ? msg('wordLimit') : msg('wordExportError'), true);
    } finally { setBookWriting(false); }
  };
}
$('#lex-paste').onclick = () => {
  if (bookWriting) return;
  if (!pastePanel.hidden) return pasteText.focus();
  clearBookTransfer();
  pastePanel.hidden = false;
  $('#lex-paste').setAttribute('aria-expanded', 'true');
  pasteText.focus();
};
pasteText.oninput = resetWordPreview;
function pasteIssue(issue) {
  switch (issue.reason) {
    case 'word': return msg('pasteWord', issue);
    case 'meaning': return msg('pasteMeaning', issue);
    case 'columns': return msg('pasteColumns', issue);
    case 'length': return msg('pasteLength', issue);
    default: return msg('pasteQuotes', issue);
  }
}
function showPasteResults(report) {
  const { samples, errors } = report;
  const summary = msg('pasteSummary', { ...report, errors: errors.length });
  $('#paste-summary').textContent = summary;
  const issues = $('#paste-errors');
  issues.hidden = !errors.length;
  issues.textContent = errors.map(pasteIssue).join('\n');
  issues.scrollTop = 0;
  pastePage = { offset: 0, size: samples.length, total: report.added, loading: false };
  showPastePage(samples, 0);
  $('#paste-results').hidden = false;
}
function showPastePage(samples, offset) {
  const examples = $('#paste-samples');
  examples.hidden = !samples.length;
  if (!samples.length) return;
  const lines = samples.map(({ word, meaning, sentence }) =>
    [word, meaning, sentence].filter(Boolean).join(' · '));
  examples.textContent = [msg('pasteSamples'), ...lines].join('\n');
  examples.scrollTop = 0;
  pastePage.offset = offset;
  const last = offset + samples.length, total = pastePage.total;
  $('#paste-pages').hidden = pastePage.size >= total;
  $('#paste-range').textContent = msg('wordRange', { first: offset + 1, last, total });
  $('#paste-prev').setAttribute('aria-disabled', String(offset === 0));
  $('#paste-next').setAttribute('aria-disabled', String(last >= total));
}
async function movePastePage(direction) {
  const page = pastePage;
  if (pendingWordId === null || !page || page.loading || !page.size) return;
  const offset = page.offset + direction * page.size;
  if (offset < 0 || offset >= page.total) return;
  page.loading = true;
  $('#paste-range').textContent = msg('wordChecking');
  try {
    const samples = await invoke('pasted_words_page', { id: pendingWordId, offset });
    if (page !== pastePage) return;
    if (!Array.isArray(samples) || samples.length !== Math.min(page.size, page.total - offset)) {
      throw new Error();
    }
    showPastePage(samples, offset);
  } catch (err) {
    if (page !== pastePage) return;
    resetWordPreview();
    bookMessage(err === 'expired' ? msg('wordExpired') : msg('pasteFailed'), true);
    pasteCheck.focus();
  } finally { page.loading = false; }
}
$('#paste-prev').onclick = () => movePastePage(-1);
$('#paste-next').onclick = () => movePastePage(1);
pasteCheck.onclick = async () => {
  if (bookWriting || pastePanel.hidden || pasteCheck.disabled) return;
  const request = resetWordPreview();
  const content = pasteText.value;
  if (!content.trim() && !content.includes('\t')) return bookMessage(msg('pasteEmpty'), true);
  // Rust enforces the UTF-8 limit too. Avoid sending an oversized draft over IPC.
  const limit = 20 * 1024 * 1024;
  if (content.length > limit || (content.length > limit / 3 && new TextEncoder().encode(content).length > limit)) {
    return bookMessage(msg('pasteLimit'), true);
  }
  pasteCheck.disabled = true;
  bookMessage(msg('wordChecking'));
  try {
    const report = await invoke('preview_pasted_words', { content });
    if (request !== bookRequest) return discardWordPreview(report.id);
    bookMessage('');
    if (!report.added && !report.skipped && !report.errors.length) return bookMessage(msg('pasteEmpty'), true);
    if (report.added && (!Number.isSafeInteger(report.id) || report.id <= 0)) {
      return bookMessage(msg('wordExpired'), true);
    }
    if (report.added && (!report.samples?.length || report.samples.length > report.added)) {
      discardWordPreview(report.id);
      return bookMessage(msg('pasteFailed'), true);
    }
    showPasteResults(report);
    if (!report.added) return;
    pendingWordId = report.id;
    $('#paste-close').hidden = true;
    $('#word-summary').hidden = true;
    $('#word-apply').setAttribute('aria-describedby', 'paste-summary');
    $('#word-preview').hidden = false;
    $('#word-apply').focus();
  } catch (err) {
    if (request !== bookRequest) return;
    bookMessage(err === 'limit' ? msg('pasteLimit') : err === 'expired' ? msg('wordExpired') : msg('pasteFailed'), true);
  } finally {
    if (request === bookRequest) pasteCheck.disabled = false;
  }
};
$('#lex-import').onclick = () => {
  if (bookWriting) return;
  clearBookTransfer();
  $('#word-file').click();
};
$('#word-file').onchange = async ({ target }) => {
  const file = target.files?.[0];
  target.value = '';
  if (bookWriting || curView !== 'lexicon' || lexTab !== 'words') return;
  const request = clearBookTransfer();
  if (!file) return;
  if (file.size > 20 * 1024 * 1024) return bookMessage(msg('wordLimit'), true);
  bookMessage(msg('wordChecking'));
  let content;
  try {
    content = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    if (request === bookRequest) bookMessage(msg('wordReadError'), true);
    return;
  }
  if (request !== bookRequest) return;
  try {
    const report = await invoke('preview_wordbook', { content });
    if (request !== bookRequest) return discardWordPreview(report.id);
    if (report.table) {
      if (!validTablePreview(report)) {
        discardWordPreview(report.id);
        return bookMessage(msg('wordInvalid'), true);
      }
      filePreview = report;
      pendingWordId = report.id;
      bookMessage('');
      $('#word-preview').hidden = $('#file-results').hidden = false;
      renderFilePreview();
      (filePolicy.disabled ? $('#word-apply').disabled ? $('#word-cancel') : $('#word-apply') : filePolicy).focus();
      return;
    }
    if (!report.added) return bookMessage(msg('wordNoChanges', report));
    if (!Number.isSafeInteger(report.id) || report.id <= 0) return bookMessage(msg('wordExpired'), true);
    pendingWordId = report.id;
    bookMessage('');
    $('#word-summary').textContent = msg('wordPreview', report);
    $('#word-preview').hidden = false;
    $('#word-apply').focus();
  } catch (err) {
    if (request === bookRequest) {
      const message = err === 'limit' ? msg('wordLimit') : err === 'expired' ? msg('wordExpired') : msg('wordInvalid');
      bookMessage(message, true);
    }
  }
};
$('#paste-close').onclick = $('#word-cancel').onclick = () => {
  const trigger = pastePanel.hidden ? $('#lex-import') : $('#lex-paste');
  clearBookTransfer();
  trigger.focus();
};
async function reloadImportedWords(navigation) {
  refreshVisibleStats();
  const mutation = lexMutationRevision;
  const entries = await invoke('lexicon_list');
  if (navigation !== navigationId || mutation !== lexMutationRevision) {
    refreshWindow();
    return false;
  }
  known = new Set(entries.map(entry => entry.word));
  knownChanged();
  if (curView === 'lexicon') {
    resetTagSelection();
    lexEntries = entries;
    if (lexTab === 'words') renderLexicon();
  }
  return true;
}
async function undoWordbookImport(receipt) {
  if (bookWriting || curView !== 'lexicon' || lexTab !== 'words') return;
  const request = clearBookTransfer();
  const navigation = navigationId;
  setBookWriting(true);
  $('#lex-import-history').focus();
  bookMessage(msg('wordSaving'));
  lexMutationRevision++;
  let saved = false;
  try {
    const report = await invoke('undo_wordbook_import', receipt);
    saved = true;
    if (curView === 'main') studyPlans.refreshHome();
    if (!await reloadImportedWords(navigation)) return;
    refreshWindow();
    if (request === bookRequest) bookMessage(msg('batchResult', report));
  } catch (err) {
    if (saved) refreshWindow();
    if (request !== bookRequest) return;
    const text = saved ? msg('batchReloadFailed') : err === 'expired' ? msg('batchChanged')
      : err === 'empty' ? msg('batchNoUndo') : msg('batchUndoFailed');
    bookMessage(text, true);
  } finally { setBookWriting(false); }
}
$('#word-apply').onclick = async () => {
  if (pendingWordId === null || bookWriting || $('#word-apply').disabled) return;
  const id = pendingWordId;
  const table = !!filePreview;
  const merge = filePolicy.value === 'merge';
  if (table && !(filePreview.added || (merge && filePreview.table.mergeable))) return;
  const pasted = !pastePanel.hidden;
  const draft = pasted ? pasteText.value : '';
  pendingWordId = null;
  return saveImportedWords('import_wordbook', table ? { id, merge } : { id }, table ? 'fileImported' : 'wordAdded',
    pasted ? '#lex-paste' : '#lex-import', draft);
};
async function saveImportedWords(command, args, success, trigger, draft) {
  const request = clearBookTransfer();
  setBookWriting(true);
  $(trigger).focus();
  bookMessage(msg('wordSaving'));
  let saved = false;
  const navigation = navigationId;
  lexMutationRevision++;
  try {
    const report = await invoke(command, args);
    saved = true;
    if (command === 'apply_wordbook_merge') refreshWindow();
    if (!await reloadImportedWords(navigation)) return;
    if (request === bookRequest) bookMessage(msg(success, report));
  } catch (err) {
    if (request === bookRequest) {
      if (draft && !saved) {
        pastePanel.hidden = false;
        $('#lex-paste').setAttribute('aria-expanded', 'true');
        pasteText.value = draft;
        pasteText.focus();
      }
      const message = saved ? msg('wordReloadError') : err === 'expired' ? msg('wordExpired') : msg('wordSaveError');
      bookMessage(message, true);
    }
  } finally { setBookWriting(false); }
}
$('#lex-backup').onclick = async () => {
  if (bookWriting) return;
  const feedback = ++lexFeedbackRequest;
  clearBookTransfer();
  try {
    const path = await invoke('export_backup');
    if (feedback === lexFeedbackRequest) sayLex(msg('backupSaved', { path }));
  } catch (err) {
    if (feedback === lexFeedbackRequest) sayLex(errorText(err));
  }
};
$('#lex-book-backup').onclick = async () => {
  if (bookWriting) return;
  const request = clearBookTransfer();
  setBookWriting(true);
  bookMessage(msg('wordSaving'));
  try {
    const path = await invoke('export_wordbook_backup');
    if (request === bookRequest) bookMessage(msg('backupSaved', { path }));
  } catch (err) {
    if (request === bookRequest) bookMessage(err === 'empty' ? msg('bookBackupEmpty')
      : err === 'limit' ? msg('bookBackupLimit') : msg('wordExportError'), true);
  } finally { setBookWriting(false); }
};

function restoreError(err) {
  switch (err) {
    case 'empty': return msg('bookRestoreEmpty');
    case 'version': return msg('bookRestoreVersion');
    case 'checksum': return msg('bookRestoreChecksum');
    case 'changed': return msg('bookRestoreChanged');
    case 'limit': return msg('bookBackupLimit');
    case 'save': return msg('bookRestoreFailed');
    default: return msg('bookRestoreInvalid');
  }
}
function renderRestorePreview() {
  if (!pendingRestore) return;
  const { preview } = pendingRestore;
  for (const id of ['#restore-mode', '#restore-merge', '#restore-replace']) $(id).hidden = !!preview;
  for (const id of ['#book-restore-details', '#book-restore-skip', '#book-restore-overwrite']) $(id).hidden = !preview;
  if (preview) {
    $('#book-restore-summary').textContent = msg('bookRestorePreview', preview);
    $('#book-restore-goals').textContent = msg('bookRestoreGoals', preview);
  }
  el.restoreBar.hidden = false;
}
$('#lex-restore').onclick = () => {
  if (bookWriting) return;
  clearBookTransfer();
  el.restoreFile.click();
};
el.restoreFile.onchange = async ({ target }) => {
  const file = target.files?.[0];
  target.value = '';
  if (bookWriting || curView !== 'lexicon' || lexTab !== 'words') return;
  const request = clearBookTransfer();
  if (!file) return;
  if (!file.size) return bookMessage(msg('bookRestoreEmpty'), true);
  if (file.size > 20 * 1024 * 1024) return bookMessage(msg('bookBackupLimit'), true);
  bookMessage(msg('wordChecking'));
  let content;
  try {
    content = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    if (request === bookRequest) bookMessage(msg('fileFailed'), true);
    return;
  }
  if (request !== bookRequest) return;
  try {
    const preview = await invoke('preview_wordbook_backup', { content });
    if (request !== bookRequest) return;
    // null alone identifies a validated legacy full backup.
    if (preview !== null && (!preview?.words || !preview.checksum || !preview.current)) {
      return bookMessage(msg('bookRestoreInvalid'), true);
    }
    pendingRestore = { content, preview };
    bookMessage('');
    renderRestorePreview();
    $(preview ? '#book-restore-skip' : '#restore-merge').focus();
  } catch (err) {
    if (request === bookRequest) bookMessage(restoreError(err), true);
  }
};
$('#restore-cancel').onclick = () => {
  clearBookTransfer();
  $('#lex-restore').focus();
};
async function restoreWordbook(mode) {
  if (!pendingRestore?.preview || bookWriting) return;
  const { content, preview: { checksum: expected, current } } = pendingRestore;
  const request = clearBookTransfer();
  const navigation = navigationId;
  setBookWriting(true);
  $('#lex-restore').focus();
  bookMessage(msg('wordSaving'));
  lexMutationRevision++;
  let saved = false;
  try {
    const report = await invoke('restore_wordbook_backup', { content, mode, expected, current });
    saved = true;
    if (report.added || report.updated || report.plans_applied) {
      if (curView === 'main') studyPlans.refreshHome();
      if (!await reloadImportedWords(navigation)) return;
      refreshWindow();
    }
    if (request === bookRequest) bookMessage(msg('bookRestoreResult', report));
  } catch (err) {
    if (saved) refreshWindow();
    if (request === bookRequest) bookMessage(saved ? msg('wordReloadError') : restoreError(err), true);
  } finally { setBookWriting(false); }
}
$('#book-restore-skip').onclick = () => restoreWordbook('skip');
$('#book-restore-overwrite').onclick = () => restoreWordbook('overwrite');
const doRestore = async (merge) => {
  if (pendingRestore?.preview !== null || bookWriting) return;
  const json = pendingRestore.content;
  setBookWriting(true);
  pendingRestore = null;
  el.restoreBar.hidden = true;
  const navigation = navigationId;
  lexMutationRevision++;
  try {
    const r = await invoke('import_backup', { jsonContent: json, merge });
    refreshWindow();
    refreshVisibleStats();
    if (navigation !== navigationId) return;
    await openLexicon();
    sayLex(msg('restored', {
      action: msg(merge ? 'merged' : 'replaced'), added: r.lexiconAdded,
      updated: r.lexiconUpdated, history: r.historyAdded,
    }));
  } catch (err) { sayLex(errorText(err)); }
  finally { setBookWriting(false); }
};
$('#restore-merge').onclick = () => doRestore(true);
$('#restore-replace').onclick = () => doRestore(false);

// ---------- 设置 ----------
let savedOcrLanguages = ['auto'];
// The recorder only edits the draft. Existing global shortcuts can arrive through the
// native callback instead of keydown, so route those presses here while recording.
const hotkeyRows = ['capture', 'clipboard', 'lens'].map(name => ({
  input: el.form.elements['hotkey_' + name],
  record: $(`#hotkey-${name}-record`),
  clear: $(`#hotkey-${name}-clear`),
  error: $(`#hotkey-${name}-error`),
}));
let recording = null;
let recordingSession = 0;
let validHotkeys = null;

// Keep a native failure attached to the exact shortcut that was tried. Editing
// another row must not erase it. A retry may now succeed without any edits.
function attachFailure(error, values) {
  const match = /^(shortcutFailed|shortcutReleaseFailed|invalidShortcut|duplicateShortcut|hotkeyReserved):([0-2])$/.exec(error);
  if (!match) return false;
  const slot = Number(match[2]);
  hotkeyRows[slot].failure = { reason: match[1], value: values[slot] };
  return true;
}

function showStartupFailures() {
  for (const row of hotkeyRows) row.failure = null;
  for (const error of inactiveHotkeys) {
    // Local duplicate warnings depend on both values. Recompute on every edit.
    if (!error.startsWith('duplicateShortcut:')) attachFailure(error, activeHotkeys);
  }
}

function checkHotkeys({ focus = false, retry = false } = {}) {
  const values = hotkeyRows.map(row => row.input.value);
  const { keys, issues } = inspectHotkeys(values);
  const recordLabel = msg('hotkeyRecord');
  hotkeyRows.forEach((row, i) => {
    if (retry || row.failure?.value !== values[i]) row.failure = null;
    if (!issues[i] && row.failure) {
      issues[i] = msg(row.failure.reason, { shortcut: keys[i] || values[i] });
    }
    const listening = row === recording;
    const label = listening ? msg('cancel') : recordLabel;
    const error = listening ? msg('hotkeyListening') : issues[i];
    const pressed = String(listening), invalid = String(!!issues[i]);
    if (row.record.getAttribute('aria-pressed') !== pressed) row.record.setAttribute('aria-pressed', pressed);
    if (row.record.textContent !== label) row.record.textContent = label;
    if (row.input.getAttribute('aria-invalid') !== invalid) row.input.setAttribute('aria-invalid', invalid);
    row.error.classList.toggle('listening', listening);
    if (row.error.textContent !== error) row.error.textContent = error;
  });
  const first = issues.findIndex(Boolean);
  // Only reuse a clean rendering. Errors and recording prompts need fresh translations.
  validHotkeys = first === -1 && !recording ? values : null;
  if (focus && first !== -1) {
    clearSettingsSearch();
    hotkeyRows[first].input.focus();
    hotkeyRows[first].input.scrollIntoView({ block: 'center' });
  }
  return { values, keys, invalid: first !== -1 };
}

function endRecording() {
  if (!recording) return false;
  recording = null;
  invoke('set_hotkey_recording', { active: false, session: recordingSession }).catch(() => {});
  return true;
}
function stopRecording() {
  if (endRecording()) checkHotkeys();
}
function acceptRecording(value) {
  if (!recording) return;
  recording.input.value = value;
  stopRecording();
}
function recordKeydown(e) {
  if (e.key === 'Tab' && !e.metaKey && !e.ctrlKey && !e.altKey) { stopRecording(); return; }
  e.preventDefault();
  if (e.repeat || e.isComposing) return;
  if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey) { stopRecording(); return; }
  if (['Control', 'Meta', 'Shift', 'Alt', 'AltGraph'].includes(e.key)) return;
  const value = recordedHotkey(e);
  if (value) acceptRecording(value);
  else recording.error.textContent = msg('hotkeyInvalid');
}
listen('hotkey-recorded', ({ payload }) => {
  if (!recording || !Array.isArray(payload) || payload[0] !== recordingSession) return;
  const value = normalizeHotkey(payload[1]);
  if (value) acceptRecording(value);
});
window.addEventListener('blur', stopRecording);
window.addEventListener('pagehide', stopRecording);
document.addEventListener('pointerdown', e => {
  if (recording && e.target !== recording.record) stopRecording();
});
hotkeyRows.forEach(row => {
  row.input.oninput = () => { endRecording(); checkHotkeys(); };
  row.record.onclick = () => {
    if (recording === row) return stopRecording();
    endRecording();
    recording = row;
    row.record.focus();
    checkHotkeys();
    const session = ++recordingSession;
    invoke('set_hotkey_recording', { active: true, session }).catch(() => {
      if (recording !== row || recordingSession !== session) return;
      stopRecording();
      row.error.textContent = msg('hotkeyRecordFailed');
    });
  };
  row.clear.onclick = () => {
    endRecording();
    row.input.value = '';
    checkHotkeys();
  };
});
$('#hotkey-defaults').onclick = () => {
  endRecording();
  hotkeyRows.forEach(({ input }, i) => { input.value = defaultHotkeys[i]; });
  checkHotkeys();
};

function setFormField(input, value) {
  if (!input) return;
  if (input.type === 'checkbox') input.checked = !!value;
  else input.value = Array.isArray(value) ? (value[0] ?? '') : value;
}

function applyConfigToForm(cfg) {
  stopRecording();
  savedOcrLanguages = normalizeOcrLanguages(cfg.ocr_languages);
  el.uiLang.value = i18n.normalize(cfg.ui_lang);
  for (const [k, v] of Object.entries(cfg)) {
    if (k !== 'ui_lang') setFormField(el.form.elements[k], v);
  }
  if ('hotkey_capture' in cfg) showStartupFailures();
  checkHotkeys();
}

const activeProfile = () => profiles.find((p) => p.id === activeProfileId);
// Reuse generated names across both menus and the active service title.
// Keep them off the serialized profiles. Reloading creates new objects even
// when an ID survives a rename.
const numberedLabels = new WeakMap();
function profileLabel(p) {
  if (!p) return '';
  if (p.id === 'default' && (p.name === '默认方案' || p.name === 'Default profile')) return msg('defaultProfile');
  let cached = numberedLabels.get(p);
  if (!cached || cached.name !== p.name) {
    const numbered = /^(?:Profile|方案) (\d+)$/.exec(p.name);
    if (!numbered) return p.name || p.id;
    cached = { name: p.name, number: numbered[1], labels: {} };
    numberedLabels.set(p, cached);
  }
  return cached.labels[i18n.locale] ??= msg('profileNumber', { number: cached.number });
}

function rebuildProfileSelect() {
  const sel = el.profileSelect;
  sel.textContent = '';
  for (const p of profiles) {
    const o = document.createElement('option');
    o.value = p.id;
    o.textContent = profileLabel(p);
    sel.append(o);
  }
  sel.value = activeProfileId;
  $('#btn-profile-del').disabled = profiles.length <= 1;
}

// A settings transfer changes the locale, never the set of profiles. Keep the
// selected options in place and format each shared label just once.
function relabelProfileOptions() {
  const settings = el.profileSelect.children;
  const quick = el.profileQuick.children;
  if (settings.length !== profiles.length || quick.length !== profiles.length ||
      profiles.some(({ id }, i) => settings[i].value !== id || quick[i].value !== id)) {
    // A concurrent profile edit may still be updating the menus.
    rebuildProfileSelect();
    renderProfileQuick();
    return;
  }
  for (let i = 0; i < profiles.length; i++) {
    const label = profileLabel(profiles[i]);
    if (settings[i].textContent !== label) settings[i].textContent = label;
    if (quick[i].textContent !== label) quick[i].textContent = label;
  }
}

// 后端返回的 profiles 里没有 api_key：保留本地已知的 Key，
// 激活方案的 Key 由顶层 api_key 字段带回来。
// keepLocalEdits：切换/删除时保留其它方案里还没保存的编辑
// Only the active profile, model or locale can change the service tooltip.
function updateServiceTitle(profile) {
  profileName = profileLabel(profile);
  serviceTitle = profileName && model ? profileName + ' · ' + model : profileName || model || '';
}

function syncProfilesFromConfig(cfg, { keepLocalEdits = false } = {}) {
  const local = new Map(profiles.map((p) => [p.id, p]));
  profiles = (cfg.profiles || []).map((p) => {
    const l = local.get(p.id);
    const api_key = (p.id === cfg.active_profile_id ? cfg.api_key : l?.api_key) || '';
    return keepLocalEdits && l && p.id !== cfg.active_profile_id ? { ...l, api_key } : { ...p, api_key };
  });
  activeProfileId = cfg.active_profile_id || profiles[0]?.id || 'default';
  const act = activeProfile();
  if (act) act.api_key = cfg.api_key || '';
  updateServiceTitle(act);
  rebuildProfileSelect();
  renderProfileQuick();
}

// 表单里编辑的是激活方案：切换/新建/保存前先把当前表单值收进内存方案
function captureFormIntoProfile() {
  const p = activeProfile();
  if (!p) return;
  const f = el.form.elements;
  p.base_url = f.base_url.value.trim();
  p.model = f.model.value.trim();
  p.temperature = parseTemperature(f.temperature.value);
  p.api_key = f.api_key.value.trim();
}

function bindKeyHint() {
  const key = isLocalEndpoint(el.form.elements.base_url.value) ? 'localHint' : 'keyHint';
  if (el.keyHint.dataset.i18n !== key) el.keyHint.dataset.i18n = key;
  return key;
}
function updateKeyHint() {
  el.keyHint.textContent = msg(bindKeyHint());
}

// Startup preferences may arrive after review has begun. Keep the current
// card, focus and outstanding reads intact while translating dynamic labels.
function relabelScopedReview() {
  renderUndoButton();
  renderDictationFeedback();
  renderRoundPlan(rvRoundPlan);
  if (rvTag !== null) $('#rv-tag').textContent = tagLabel(rvTag);
  const status = $('#rv-status');
  if (!status.hidden) status.textContent = msg(status.dataset.messageKey);
  $('#rv-mode').textContent = echoModeLabel(nextEchoMode(rvMode));
  if (rvTimed?.preview) return renderFocusPreview();
  if (rvTimed?.step) syncFocus();
  if ($('#rv-daily').hidden) return;
  renderRvTop();
  if (!$('#rv-goal-error').hidden) {
    const invalid = rvGoal.input.getAttribute('aria-invalid') === 'true';
    $('#rv-goal-error').textContent = msg(invalid ? 'reviewGoalInvalid' : 'reviewGoalFailed');
  }
  if (!rvCur) return reviewSummary();
  renderPrompt();
  if (rvRevealed) renderGradeIntervals();
}

function applyLanguage(code) {
  const next = i18n.normalize(code);
  el.uiLang.value = next;
  if (i18n.locale === next) return;
  // Resolve the live draft before applying the page bindings. A local service
  // should never briefly display the remote service hint during an import.
  bindKeyHint();
  i18n.apply(next);
  localLabels = readLocalLabels();
  updateOcrLabel();
  // Imports can change language without closing Settings. Retire transient
  // notices from the old locale, but keep any active shortcut warning.
  resetSettingsMessage();
  if (settingsSearch.value) filterSettings();
  refreshHotkeyLabels(registeredHotkeys, lensHint.key);
  // The page bindings already translated all idle Record buttons. Recheck
  // even a silent form edit, but leave unchanged clean rows alone.
  if (!validHotkeys || recording || hotkeyRows.some((row, i) =>
    row.failure || row.input.value !== validHotkeys[i])) checkHotkeys();
  renderSourceLanguage();
  updateServiceTitle(activeProfile());
  renderPermission();
  // The badge is numeric. With no reviews, i18n.apply already restored Echo.
  if (dueCount) renderDueLabels(dueCount);
  if (!el.chip.hidden) setMode(mode);
  if (!el.err.hidden) renderError();
  if (lastHits) renderHits(lastHits);
  if (collectedCount !== undefined) renderCollected();
  renderStatus();
  if (lastDiagnostics) renderDiagnosticLabels(lastDiagnostics);
  renderUpdates();
  studyPlans.relabel();
  reviewDecks.relabel();
  importHistory.relabel();
  bookMerge.relabel();
  renderFilePreview();
  renderRestorePreview();
  if (packStatus) renderDictionaryLabel();
  if (curView === 'wrong') renderFocusBook();
  if (curView === 'lexicon' && lexTab === 'words') renderLexicon({ page: lexPage });
  if (curView === 'stats') {
    renderTagMastery({ relabel: true });
    backlogPanel.relabel();
    retentionPanel.relabel();
    calibrationPanel.relabel();
    dictationHistory.relabel();
    for (const format of statsQueueFormats) {
      const notice = statsQueues?.[format].notice;
      if (notice) $(`#stats-${format}-copy-status`).textContent = notice();
    }
    renderWeakCount();
    renderUpcomingCount();
    if (statsForecast?.total) renderForecastDays();
    if (statsForecastNotice) $('#stats-forecast-copy-status').textContent = statsForecastNotice();
  }
  if (curView === 'review' && !rvPlan) relabelScopedReview();
  if (curView === 'confusion') confusion.relabel();
  if (curView === 'vocab') vocab.relabel();
  if (curView === 'exam') exam.relabel();
  if (curView === 'writing') writing.relabel();
  mistakes.relabel();
  if (curView === 'causes') mistakes.open();
  if (curView === 'guess') guess.relabel();
  if (curView === 'leech') leech.relabel();
  if (curView === 'sentence') sentencePractice.relabel();
  if (curView === 'parts') wordParts.relabel();
  if (curView === 'stories') rootStories.relabel();
  if (curView === 'families') familyExplorer.relabel();
  if (curView === 'race') spellingRace.relabel();
  if (curView === 'collocation') collocations.relabel();
  if (curView === 'listening') listening.relabel();
  if (curView === 'grammar') grammar.relabel();
  if (curView === 'clinic') clinic.relabel();
  if (curView === 'pairs') pairs.relabel();
  if (curView === 'shadow') shadow.relabel();
  if (curView === 'role') role.relabel();
  if (curView === 'timed') timed.relabel();
  if (curView === 'reader') reader.relabel();
  if (curView === 'article') article.relabel();
  if (curView === 'checkIn') checkIns.relabel();
  achievements.relabel();
  reviewPlanner.relabelReminder();
  if (curView === 'planner') reviewPlanner.relabel();
  if (rvPlan) renderQueueContent(rvPage);
  if (curView === 'tomorrow') renderTomorrowLabels();
  if (curView === 'mastered') {
    renderMasteredRows(masteredBook.groups);
    renderMasteredLabels();
  }
  if (rvReceipt) renderReviewReceipt(rvReceipt);
  if (statsCalendarNotice) $('#stats-calendar-message').textContent = statsCalendarNotice();
  if (flashcardsNotice) $('#queue-flashcards-message').textContent = flashcardsNotice();
  if (queueCopy) renderQueueCopyStatus();
  if (curView === 'report') {
    if (weeklyViewData) renderWeeklyReportView();
    else if (!$('#weekly-report-insufficient').hidden) $('#weekly-report-insufficient').textContent = msg('weeklyLoadError');
  }
}

// Creating a profile also persists settings. Apply a pending language choice only on Save.
async function persistConfig({ saveLanguage = false } = {}) {
  if (applyingSettings) return false;
  endRecording();
  const { values: submittedKeys, keys, invalid } = checkHotkeys({ focus: true, retry: true });
  if (invalid) return false;
  resetTransfer();
  const cfg = readForm(keys);
  if (!saveLanguage) cfg.ui_lang = i18n.locale;
  const bad = validateSettings({
    base_url: cfg.base_url, model: cfg.model, temperature: el.form.elements.temperature.value,
    allow_insecure_http: cfg.allow_insecure_http,
  });
  if (bad) { clearSettingsSearch(); say(bad, 'err'); return false; }
  try {
    await invoke('save_config', { config: cfg });
    hotkeyStatusPending = false;
    inactiveHotkeys = [];
    hotkeyNotice = '';
    renderHotkeys(cfg);
    if (statusNotice === 'hotkeyUnavailable' || statusNotice === 'hotkeyRestoreFailed') showNotice('');
    model = cfg.model;
    updateServiceTitle(activeProfile());
    applyLanguage(cfg.ui_lang);
    rebuildProfileSelect();
    renderProfileQuick();
    // 表单空 Key 可能已被后端用钥匙串旧值回填：以 get_config 的实际状态判定引导卡
    const fresh = await invoke('get_config');
    syncSetup(fresh);
    return true;
  } catch (err) {
    if (err === 'hotkeyRestoreFailed') {
      hotkeyStatusPending = false;
      hotkeyNotice = err;
      renderHotkeys();
      showNotice(err);
      say(msg(err), 'err');
    } else if (attachFailure(String(err), submittedKeys)) {
      if (!checkHotkeys({ focus: true }).invalid) say(msg('hotkeyDraftChanged'), 'err');
    } else {
      say(errorText(err), 'err');
    }
    return false;
  }
}

el.profileSelect.onchange = async (e) => {
  const id = e.target.value;
  if (id === activeProfileId) return;
  captureFormIntoProfile(); // 未保存的编辑留给旧方案
  try {
    const cfg = await invoke('switch_profile', { id });
    syncProfilesFromConfig(cfg, { keepLocalEdits: true });
    applyConfigToForm(cfg);
    updateKeyHint();
    say(msg('switched', { name: profileLabel(activeProfile()) || id }), 'ok');
  } catch (err) {
    say(errorText(err), 'err');
    rebuildProfileSelect();
  }
};

$('#btn-profile-new').onclick = async () => {
  captureFormIntoProfile();
  const f = el.form.elements;
  // 新方案默认克隆当前表单，点下方预设可一键改填
  profiles.push({
    id: newProfileId(),
    name: 'Profile ' + (profiles.length + 1),
    base_url: f.base_url.value.trim(),
    model: f.model.value.trim(),
    temperature: parseTemperature(f.temperature.value),
    api_key: f.api_key.value.trim(),
  });
  const prev = activeProfileId;
  activeProfileId = profiles.at(-1).id;
  if (await persistConfig()) {
    rebuildProfileSelect();
    say(msg('profileAdded', { name: profileLabel(activeProfile()) }), 'ok');
  } else {
    profiles.pop();
    activeProfileId = prev;
    rebuildProfileSelect();
  }
};

$('#btn-profile-del').onclick = async () => {
  if (profiles.length <= 1) return;
  const name = profileLabel(activeProfile()) || activeProfileId;
  try {
    const cfg = await invoke('delete_profile', { id: activeProfileId });
    syncProfilesFromConfig(cfg, { keepLocalEdits: true });
    applyConfigToForm(cfg);
    updateKeyHint();
    say(msg('profileRemoved', { name }), 'ok');
  } catch (err) {
    say(errorText(err), 'err');
  }
};

document.querySelectorAll('.preset').forEach((b) => {
  b.onclick = () => {
    const preset = PROFILE_PRESETS[b.dataset.preset];
    if (!preset) return;
    el.form.elements.base_url.value = preset.base_url;
    el.form.elements.model.value = preset.model;
    updateKeyHint();
    say(msg('presetFilled', { name: b.textContent }), 'ok');
  };
});

const settingsSearch = $('#settings-search');
let searchSettings;

function createSettingsFilter() {
  const rows = document.querySelectorAll('[data-setting]');
  const headings = new Map();
  for (const node of document.querySelectorAll('[data-setting-heading]')) {
    headings.set(node.getAttribute('data-setting-heading'), { node, visible: !node.hidden, seen: -1 });
  }
  const groups = [...headings.values()];
  let generation = 0;
  let shown = [];
  const search = window.indexSettings(rows, window.GlanceMessages, (row, group) => {
    const entry = { row, heading: headings.get(group), seen: row.hidden ? -1 : generation };
    if (entry.seen === generation) shown.push(entry);
    return entry;
  });
  const sync = $('#settings-sync');
  const clear = $('#settings-clear');
  const results = $('#settings-results');
  let lastCount = null;
  let lastLocale = i18n.locale;
  // At most one label per possible match count in the current locale.
  const feedback = [];
  return value => {
    const query = value.trim();
    const matches = search(query);
    // Mark this generation's hits before hiding rows that dropped out.
    generation++;
    for (let i = 0; i < matches.length; i++) {
      const entry = matches[i];
      if (entry.seen !== generation - 1) entry.row.hidden = false;
      entry.seen = generation;
      if (entry.heading) entry.heading.seen = generation;
    }
    for (let i = 0; i < shown.length; i++) {
      const entry = shown[i];
      if (entry.seen === generation) continue;
      entry.row.hidden = true;
      // Invalidate a pending preview even if its IPC reply arrives after clearing.
      if (entry.row === sync) resetTransfer();
    }
    shown = matches;
    for (let i = 0; i < groups.length; i++) {
      const group = groups[i];
      const visible = group.seen === generation;
      if (group.visible !== visible) {
        group.visible = visible;
        group.node.hidden = !visible;
      }
    }

    // Whitespace can still be cleared, but it does not activate filtering.
    const empty = value === '';
    if (clear.hidden !== empty) clear.hidden = empty;
    const active = query !== '';
    const count = active ? matches.length : null;
    if (active !== (lastCount !== null)) el.settings.classList.toggle('searching', active);
    const locale = i18n.locale;
    if (count !== lastCount || lastLocale !== locale) {
      if (lastLocale !== locale) feedback.length = 0;
      if (count !== null && feedback[count] === undefined) {
        feedback[count] = count ? msg('settingsMatches', { count }) : msg('settingsNoResults');
      }
      results.textContent = count === null ? '' : feedback[count];
      lastCount = count;
      lastLocale = locale;
    }
    el.settings.scrollTop = 0;
  };
}

function filterSettings() {
  searchSettings ??= createSettingsFilter();
  searchSettings(settingsSearch.value);
}

function clearSettingsSearch(focus = false) {
  if (settingsSearch.value) {
    settingsSearch.value = '';
    filterSettings();
  }
  if (focus) settingsSearch.focus();
}

settingsSearch.oninput = filterSettings;
$('#settings-clear').onclick = () => clearSettingsSearch(true);
// Native validation happens before submit and must be able to focus the field.
el.form.addEventListener('invalid', () => clearSettingsSearch(), true);

async function openSettings({ errorId, onboarding = false } = {}) {
  const navigation = ++navigationId;
  const cfg = await invoke('get_config');
  if (navigation !== navigationId) return;
  if (onboarding && (curView !== 'main' || !el.result.hidden || !needsSetup)) return;
  if (errorId != null && (current !== errorId || el.err.hidden || curView !== 'main')) return;
  resetTransfer();
  if (needsSetup === null || !el.setupError.hidden) {
    applyLanguage(cfg.ui_lang);
    model = cfg.model;
  }
  syncProfilesFromConfig(cfg);
  syncSetup(cfg);
  applyConfigToForm(cfg);
  updateKeyHint();
  resetSettingsMessage();
  showView('settings');
  el.settings.scrollTop = 0;
  el.uiLang.focus();
  refreshPermission();
  refreshDictionary(false);
  invoke('get_diagnostics').then(renderDiag).catch(() => {});
}

// The transfer IPC carries only validated preferences, never the provider form.
const transferLabels = {
  ui_lang: 'uiLanguage', target_lang: 'target', ocr_languages: 'ocr', translation_style: 'style',
  dictionary_mode: 'autoDict', offline_dictionary_only: 'dictionaryOnly', auto_collect: 'autoCollect',
  auto_copy: 'autoCopy', hide_on_blur: 'autoHide', lens_interval_ms: 'lensInterval',
  lens_font_size: 'settingsFontSize', lens_show_src: 'settingsSource', lens_opacity: 'opacity',
};
// The 13 portable fields share the same static controls from preview to
// confirmation. Keep fields without a control for the preview and IPC too.
const transferFields = Object.entries(transferLabels).map(([key, title]) => {
  const field = el.form.elements[key];
  return { key, title, field, checkbox: field?.type === 'checkbox', optionLabel: null };
});
const transferControls = transferFields.filter(entry => entry.field);
// A preview has at most one row per portable field. Reuse the elements by
// position, never the previous snapshot or its formatted values.
const transferRows = [];
const transferUI = {
  status: $('#settings-transfer-msg'), preview: $('#settings-preview'), changes: $('#settings-changes'),
  review: $('#settings-review'), apply: $('#settings-apply'), reset: $('#settings-reset'),
  import: $('#settings-import'), file: $('#settings-file'), searchBar: $('#settings-search-bar'),
};
let transferRequest = 0;
let pendingSettings = null;
let applyingSettings = false;

// main.js is a classic script. Keep the transfer helpers in lexical bindings
// so event handlers need no window-property lookup for each call.
const transferStatus = (text, error = false) => {
  const { status } = transferUI;
  status.textContent = text;
  const kind = error ? 'err' : 'ok';
  if (!status.classList.contains(kind)) status.className = 'msg ' + kind;
};

const resetTransfer = () => {
  if (pendingSettings) {
    transferUI.preview.hidden = true;
    transferUI.changes.textContent = '';
    for (let i = 0; i < pendingSettings.changes.length; i++) transferRows[i].values.textContent = '';
    pendingSettings = null;
  }
  if (transferUI.status.textContent) transferStatus('');
  // Invalidate late replies even when no preview has been displayed yet.
  return ++transferRequest;
};

const preferenceText = (entry, value) => {
  if (typeof value === 'boolean') return msg(value ? 'settingsOn' : 'settingsOff');
  const { key, field } = entry;
  if (key === 'lens_interval_ms') return value + ' ms';
  if (key === 'lens_font_size') return value + ' px';
  if (key === 'lens_opacity') return Number((value * 100).toFixed(3)) + '%';
  // Share one lookup per static select across both sides of every preview.
  // Read live labels so a language change never leaves old text in the list.
  if (!entry.optionLabel) {
    const options = new Map();
    for (const option of field?.options || []) options.set(option.value, option);
    entry.optionLabel = code => options.get(code)?.textContent || code;
  }
  return Array.isArray(value) ? value.map(entry.optionLabel).join(', ') : entry.optionLabel(value);
};

// Preserve unrelated edits (including service settings) without reading them.
const hasPreferenceDraft = (current) => {
  for (let i = 0; i < transferControls.length; i++) {
    const { key, field, checkbox } = transferControls[i];
    if (checkbox) {
      if (field.checked !== current[key]) return true;
    } else if (key === 'lens_interval_ms') {
      // Preserve exact text: an edit such as "0800" is still a draft.
      const value = field.value, saved = current.lens_interval_ms;
      if (value !== saved && value !== `${saved}`) return true;
    } else if (field.value !== (key === 'ocr_languages' ? current.ocr_languages[0] : current[key])) {
      return true;
    }
  }
  return false;
};

// The form shows only the first OCR language. The transfer compares the
// complete ordered list, including two separately decoded but equal lists.
const sameOcrOrder = (a, b) => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

const previewSettings = (preview, reset = false) => {
  const { current, incoming } = preview;
  if (hasPreferenceDraft(current)) return transferStatus(msg('settingsDraft'), true);
  let changes;
  for (let i = 0; i < transferFields.length; i++) {
    const entry = transferFields[i];
    const { key } = entry;
    const a = current[key], b = incoming[key];
    if (a === b || (key === 'ocr_languages' && sameOcrOrder(a, b))) continue;
    (changes ??= []).push(entry);
  }
  if (!changes) return transferStatus(reset ? msg('settingsResetSame') : msg('settingsSame'));
  for (let i = 0; i < changes.length; i++) {
    const entry = changes[i];
    const { key, title } = entry;
    if (i === transferRows.length) {
      transferRows.push({ item: document.createElement('li'), values: document.createElement('span') });
    }
    const { item, values } = transferRows[i];
    item.textContent = msg(title);
    values.textContent = preferenceText(entry, current[key]) + ' → ' + preferenceText(entry, incoming[key]);
    item.append(values);
    transferUI.changes.append(item);
  }
  pendingSettings = { preview, reset, changes };
  // Most imports already have the correct localized labels from the page.
  const review = reset ? msg('settingsResetReview') : msg('settingsReview');
  const confirm = reset ? msg('settingsResetConfirm') : msg('settingsApply');
  if (transferUI.review.textContent !== review) transferUI.review.textContent = review;
  if (transferUI.apply.textContent !== confirm) transferUI.apply.textContent = confirm;
  transferUI.preview.hidden = false;
  transferUI.preview.focus();
};

$('#settings-export').onclick = async () => {
  const request = resetTransfer();
  try {
    const path = await invoke('export_settings');
    if (request === transferRequest) transferStatus(msg('settingsExported', { path }));
  } catch (err) {
    if (request === transferRequest) transferStatus(msg(err === 'missingHome' ? err : 'settingsExportFailed'), true);
  }
};
$('#settings-discard').onclick = () => {
  const trigger = pendingSettings?.reset ? transferUI.reset : transferUI.import;
  resetTransfer();
  trigger.focus();
};
transferUI.reset.onclick = async () => {
  if (applyingSettings) return;
  const request = resetTransfer();
  try {
    const preview = await invoke('preview_settings_reset');
    if (request === transferRequest) previewSettings(preview, true);
  } catch {
    if (request === transferRequest) transferStatus(msg('settingsResetFailed'), true);
  }
};
transferUI.import.onclick = () => {
  resetTransfer();
  transferUI.file.click();
};
transferUI.file.onchange = async ({ target }) => {
  const file = target.files?.[0];
  target.value = '';
  const request = resetTransfer();
  if (!file) return;
  if (file.size > 16 * 1024) return transferStatus(msg('settingsTooLarge'), true);
  try {
    const jsonContent = await file.text();
    if (request !== transferRequest) return;
    const preview = await invoke('preview_settings', { jsonContent });
    if (request === transferRequest) previewSettings(preview);
  } catch (err) {
    if (request !== transferRequest) return;
    const key = ['settingsInvalid', 'settingsTooLarge'].includes(err) ? err : 'settingsReadFailed';
    transferStatus(msg(key), true);
  }
};
transferUI.apply.onclick = async () => {
  if (!pendingSettings || applyingSettings) return;
  const { preview, reset, changes } = pendingSettings;
  const trigger = reset ? transferUI.reset : transferUI.import;
  const request = resetTransfer();
  trigger.focus();
  if (hasPreferenceDraft(preview.current)) return transferStatus(msg('settingsDraft'), true);
  applyingSettings = true;
  el.form.inert = true;
  transferUI.searchBar.inert = true;
  try {
    await invoke('import_settings', { preview });
    // The backend checked the complete snapshot. Only the reviewed fields
    // changed, and profile labels depend on the language alone.
    stopRecording();
    const { incoming } = preview;
    if (incoming.ui_lang !== preview.current.ui_lang || incoming.ui_lang !== i18n.locale) {
      applyLanguage(incoming.ui_lang);
      relabelProfileOptions();
    }
    for (let i = 0; i < changes.length; i++) {
      const { key, field } = changes[i];
      if (key === 'ocr_languages') savedOcrLanguages = normalizeOcrLanguages(incoming[key]);
      if (key !== 'ui_lang') setFormField(field, incoming[key]);
    }
    if (request === transferRequest) transferStatus(reset ? msg('settingsResetDone') : msg('settingsApplied'));
  } catch (err) {
    const key = ['settingsInvalid', 'settingsConflict'].includes(err) ? err : 'settingsSaveFailed';
    if (request === transferRequest) transferStatus(msg(key), true);
  } finally {
    applyingSettings = false;
    el.form.inert = false;
    transferUI.searchBar.inert = false;
    // Making the form inert may have moved focus away during the write.
    if (curView === 'settings' && request === transferRequest && document.activeElement !== trigger) trigger.focus();
  }
};

let packStatus = null;
let packRequest = 0;
function renderDictionary() {
  el.dictionaryStatus.className = ['loading', 'ready', 'missing'].includes(packStatus.kind) ? 'diag-stats' : 'diag-error';
  renderDictionaryLabel();
}

function renderDictionaryLabel() {
  const status = el.dictionaryStatus;
  const { kind, count, line } = packStatus;
  switch (kind) {
    case 'loading': status.textContent = msg('dictionaryLoading'); break;
    case 'ready': status.textContent = msg('dictionaryReady', { count }); break;
    case 'missing': status.textContent = msg('dictionaryMissing'); break;
    case 'empty': status.textContent = msg('dictionaryEmpty'); break;
    case 'tooLarge': status.textContent = msg('dictionaryTooLarge'); break;
    case 'invalid': status.textContent = msg('dictionaryLine', { line }); break;
    default: status.textContent = msg('dictionaryUnreadable');
  }
}

async function refreshDictionary(reload) {
  const request = ++packRequest;
  const button = $('#btn-dictionary-reload');
  button.disabled = true;
  packStatus = { kind: 'loading' };
  renderDictionary();
  const result = await invoke('dictionary_status', { reload }).catch(() => null);
  if (request !== packRequest) return;
  packStatus = result || { kind: 'unreadable' };
  renderDictionary();
  button.disabled = false;
}

$('#btn-dictionary-reload').onclick = () => refreshDictionary(true);
$('#btn-dictionary-folder').onclick = async () => {
  try { await invoke('open_dictionary_dir'); }
  catch { say(msg('dictionaryFolderError'), 'err'); }
};

// Checks belong to this app session, independent of the editable profile and form.
const updateButton = $('#btn-check-updates');
const releasesButton = $('#btn-releases');
const updateStatus = $('#update-status');
let installedVersion = '';
let updateNotice = null;
let checkingUpdates = false, openingReleases = false, releasesFailed = false;

function renderInstalledVersion() {
  el.installedVersion.textContent = installedVersion ? msg('installedVersion', { version: installedVersion }) : '';
}

function renderUpdates() {
  if (installedVersion) renderInstalledVersion();
  if (updateNotice) updateStatus.textContent = updateNotice();
  if (releasesFailed) el.releasesError.textContent = msg('releasesFailed');
}

updateButton.onclick = async () => {
  if (checkingUpdates) return;
  checkingUpdates = true;
  // Keep keyboard focus on the button while the status region announces progress.
  updateButton.setAttribute('aria-disabled', 'true');
  updateNotice = () => msg('updateChecking');
  updateStatus.className = 'msg';
  updateStatus.textContent = updateNotice();
  try {
    const result = await invoke('check_for_updates');
    if (typeof result?.current !== 'string' || !result.current ||
        typeof result.latest !== 'string' || !result.latest) throw 'invalid';
    const { current, latest, status } = result;
    switch (status) {
      case 'available': updateNotice = () => msg('updateAvailable', { latest }); break;
      case 'current': updateNotice = () => msg('updateCurrent', { latest }); break;
      case 'ahead': updateNotice = () => msg('updateAhead', { latest }); break;
      default: throw 'invalid';
    }
    if (installedVersion !== current) {
      installedVersion = current;
      renderInstalledVersion();
    }
    updateStatus.className = 'msg ok';
  } catch (error) {
    switch (error) {
      case 'unavailable': updateNotice = () => msg('updateUnavailable'); break;
      case 'limited': updateNotice = () => msg('updateLimited'); break;
      case 'invalid': updateNotice = () => msg('updateInvalid'); break;
      default: updateNotice = () => msg('updateFailed');
    }
    updateStatus.className = 'msg err';
  } finally {
    checkingUpdates = false;
    updateButton.setAttribute('aria-disabled', 'false');
    updateStatus.textContent = updateNotice();
  }
};

releasesButton.onclick = async () => {
  if (openingReleases) return;
  openingReleases = true;
  releasesButton.setAttribute('aria-disabled', 'true');
  releasesFailed = false;
  el.releasesError.textContent = '';
  try { await invoke('open_releases'); }
  catch {
    releasesFailed = true;
    el.releasesError.textContent = msg('releasesFailed');
  } finally {
    openingReleases = false;
    releasesButton.setAttribute('aria-disabled', 'false');
  }
};

let lastDiagnostics = null;
function renderDiag(d) {
  const { version, schema_version, last_ocr_ms, last_translate_ms, total_translations, last_error } = d;
  lastDiagnostics = { version, schema_version, last_ocr_ms, last_translate_ms, total_translations, last_error };
  if (!installedVersion && version) {
    installedVersion = version;
    renderInstalledVersion();
  }
  el.diagError.hidden = !last_error;
  if (!last_error && el.diagError.textContent) el.diagError.textContent = '';
  renderDiagnosticLabels(lastDiagnostics);
}

function renderDiagnosticLabels(d) {
  const stats = [];
  if (d.schema_version != null) stats.push(msg('schema', { version: d.schema_version }));
  stats.push(msg('ocrTime', { time: d.last_ocr_ms != null ? d.last_ocr_ms + ' ms' : '—' }));
  stats.push(msg('translationTime', { time: d.last_translate_ms != null ? d.last_translate_ms + ' ms' : '—' }));
  stats.push(msg('totalTranslations', { count: d.total_translations }));
  el.diagStats.textContent = stats.join(' · ');
  if (d.last_error) el.diagError.textContent = msg('lastError', { error: errorText(d.last_error) });
}

$('#btn-open-logs').onclick = async () => {
  try { await invoke('open_log_dir'); say(msg('logsOpened'), 'ok'); }
  catch (err) { say(errorText(err), 'err'); }
};
$('#btn-copy-diag').onclick = async () => {
  try { await invoke('copy_diagnostics'); say(msg('diagCopied'), 'ok'); }
  catch (err) { say(errorText(err), 'err'); }
};

function readForm(hotkeys = hotkeyRows.map(row => row.input.value.trim())) {
  const f = el.form.elements;
  captureFormIntoProfile();
  return {
    base_url: f.base_url.value.trim(),
    api_key: f.api_key.value.trim(),
    model: f.model.value.trim(),
    ui_lang: i18n.normalize(f.ui_lang.value),
    target_lang: normalizeTargetLang(f.target_lang.value),
    ocr_languages: f.ocr_languages.value === savedOcrLanguages[0]
      ? savedOcrLanguages.slice() : [isValidOcrLanguage(f.ocr_languages.value) ? f.ocr_languages.value : 'auto'],
    temperature: parseTemperature(f.temperature.value),
    translation_style: normalizeTranslationStyle(f.translation_style.value),
    custom_prompt: sanitizeCustomPrompt(f.custom_prompt.value),
    profiles: profiles.map((p) => ({ ...p })),
    active_profile_id: activeProfileId,
    hotkey_capture: hotkeys[0],
    hotkey_clipboard: hotkeys[1],
    hotkey_lens: hotkeys[2],
    dictionary_mode: f.dictionary_mode.checked,
    offline_dictionary_only: f.offline_dictionary_only.checked,
    auto_collect: f.auto_collect.checked,
    auto_copy: f.auto_copy.checked,
    hide_on_blur: f.hide_on_blur.checked,
    extra_prompt: f.extra_prompt.value,
    lens_interval_ms: parseInt(f.lens_interval_ms.value, 10) || 700,
    history_limit: parseInt(f.history_limit.value, 10) || 200,
    launch_at_login: f.launch_at_login.checked,
    allow_insecure_http: f.allow_insecure_http.checked,
  };
}

let settingsMessageRevision = 0;
function resetSettingsMessage() {
  if (hotkeyNotice) say(msg(hotkeyNotice), 'err');
  else say('');
}
function say(text, cls = '') {
  el.msg.textContent = text;
  el.msg.className = 'msg ' + cls;
  return ++settingsMessageRevision;
}

el.form.onsubmit = async (e) => {
  e.preventDefault();
  if (await persistConfig({ saveLanguage: true })) {
    say(msg('saved'), 'ok');
    setTimeout(() => showView('main'), 500);
  }
};

$('#btn-test').onclick = async () => {
  // The native success string is localized when the request starts.
  const request = say(msg('testing'));
  try {
    const config = readForm();
    config.ui_lang = i18n.locale;
    const result = await invoke('test_connection', { config });
    if (request === settingsMessageRevision) say(result, 'ok');
  } catch (err) {
    if (request === settingsMessageRevision) say(errorText(err), 'err');
  }
};
$('#btn-cancel').onclick = () => showView('main');
$('#toggle-key').onclick = () => {
  const i = el.form.elements.api_key;
  i.type = i.type === 'password' ? 'text' : 'password';
  const button = $('#toggle-key');
  setActionLabel(button, i.type === 'password' ? 'show' : 'hide');
};

el.form.elements.base_url.oninput = updateKeyHint;

const { isArray } = Array;
function applyHotkeyStatus(errors) {
  if (!hotkeyStatusPending || !isArray(errors) || !errors.length ||
      errors.some(error => typeof error !== 'string')) return;
  inactiveHotkeys = errors;
  hotkeyNotice = errors.includes('hotkeyRestoreFailed') ? 'hotkeyRestoreFailed' : 'hotkeyUnavailable';
  renderHotkeys();
  showNotice(hotkeyNotice);
  if (curView === 'settings') {
    showStartupFailures();
    checkHotkeys();
    say(msg(hotkeyNotice), 'err');
  }
}

async function initWindowStatus() {
  // The HTML keeps the pin disabled until the initial read or its fallback settles.
  let status;
  try { status = await invoke('window_startup_status'); }
  catch { /* Fall back to the individual reads below. */ }
  // A settings save can supersede the shortcut read, but never the live pin.
  if (hotkeyStatusPending) {
    const errors = status?.hotkey_errors;
    if (!isArray(errors)) invoke('hotkey_status').then(applyHotkeyStatus).catch(() => {});
    else if (errors.length) applyHotkeyStatus(errors);
  }
  try {
    const initialPin = status?.pinned;
    setPin(typeof initialPin === 'boolean' ? initialPin : await invoke('is_pinned'));
  } catch {
    showNotice('pinFailed');
  } finally {
    pinButton.disabled = pinBusy = false;
  }
}

initWindowStatus();
achievements.start(reader.finishedText());
invoke('get_config').then((c) => {
  if (needsSetup !== null) return; // A more recent settings read already completed.
  applyLanguage(c.ui_lang);
  model = c.model;
  syncProfilesFromConfig(c);
  syncSetup(c);
}, () => {
  if (needsSetup !== null) return;
  syncSetup(null);
});
refreshPermission();
refreshWindow();
studyPlans.refreshHome();
// 窗口重获焦点（如从系统设置切回来）→ 刷新权限状态、遇见本与待复习数
window.addEventListener('focus', () => {
  refreshPermission();
  refreshWindow();
  studyPlans.refreshHome();
  achievements.refresh();
});
