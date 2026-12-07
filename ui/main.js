const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const $ = (s) => document.querySelector(s);
const {
  wordTokens, isKnownWord, sentenceAt, wordRangeIn, cloze: clozeOf,
  ago, todayStr, joinStatus, parseTemperature, escapeHtml, validateSettings,
  isValidOcrLanguage, normalizeTargetLang,
  PROFILE_PRESETS, isLocalEndpoint, sanitizeCustomPrompt, newProfileId,
  isValidTranslationStyle, normalizeTranslationStyle,
  parseTagsInput, lexiconAllTags, lexiconFilterEntries, lexiconSortEntries,
  previewIntervals, formatIntervalDays, echoModeLabel, nextEchoMode, ECHO_GRADES,
  resolveEscAction, shouldSuppressShortcut, viewForShortcut, hotkeyGlyphs,
  filterHistory, guessSpeechLang, screenPermissionStatus,
} = window.GlanceHelpers;

const el = {
  empty: $('#empty'), result: $('#result'), skeleton: $('#skeleton'),
  tr: $('#translation'), err: $('#error'), src: $('#source'), srcView: $('#source-view'), srcApp: $('#src-app'),
  chip: $('#chip'), status: $('#status'), copy: $('#btn-copy'), explain: $('#btn-explain'), pin: $('#btn-pin'),
  mode: $('#btn-mode'), edit: $('#btn-edit'), retr: $('#btn-retranslate'), back: $('#btn-back'),
  speak: $('#btn-speak'), collect: $('#btn-collect'), profileQuick: $('#profile-quick'),
  hits: $('#hits'), collected: $('#collected'),
  main: $('#view-main'), settings: $('#view-settings'), lexicon: $('#view-lexicon'),
  review: $('#view-review'), report: $('#view-report'),
  form: $('#settings-form'), msg: $('#settings-msg'),
  lexList: $('#lex-list'), lexStats: $('#lex-stats'), lexEmpty: $('#lex-empty'), lexSearch: $('#lex-search'),
  lexBar: $('#lex-bar'), lexData: $('#lex-data'), lexTag: $('#lex-tag'), lexSort: $('#lex-sort'),
  histBar: $('#hist-bar'), histClear: $('#hist-clear'),
  restoreBar: $('#restore-bar'), restoreFile: $('#restore-file'),
  emptyDefault: $('#empty-default'), onboarding: $('#onboarding'), onbHotkey: $('#onb-hotkey'),
};

let current = 0;          // 当前请求编号
let mode = 'translate';   // translate | dict | explain
let ocrMs = 0;
let model = '';
let profileName = '';     // 当前激活模型方案名（状态栏 tooltip）
let profiles = [];        // 设置页里编辑中的方案列表（api_key 只在本地内存）
let activeProfileId = 'default';
let pinned = false;
let pending = '';         // 待渲染的增量，合并到一帧，减少重排
let raf = 0;
let known = new Set();    // 遇见本里的词
let sourceText = '';
let sourceApp = '';
let backState = null;     // 点词查询前的整句结果，用于「返回整句」
let curView = 'main';     // 当前视图：main | settings | lexicon | review | report
let needsSetup = false;   // 接口还没配好（无 Key 且非本机端点）→ 空态显示两步引导
let captureHotkey = 'CommandOrControl+Shift+1'; // 当前生效的框选快捷键（引导卡片要显示）
let screenPerm = null;    // 屏幕录制权限：null=还没查 true/false=已授权与否

const MODE_LABEL = { translate: '翻译', dict: '词典', explain: '讲讲' };

// 安全 DOM 构造：替代 innerHTML，所有文本走 textContent，杜绝注入面
function elem(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

// ---------- 遇见本词形匹配（与后端一致，实现在 lib/helpers.js） ----------
const isKnown = (w) => isKnownWord(w, known);
const refreshKnown = () => invoke('lexicon_words').then((w) => { known = new Set(w); renderSource(); });

// 原文渲染为可点击的单词
function renderSource() {
  el.srcView.textContent = '';
  for (const t of wordTokens(sourceText)) {
    if (!t.word) { el.srcView.append(t.text); continue; }
    const s = document.createElement('span');
    s.className = 'w' + (isKnown(t.text) ? ' known' : '');
    s.textContent = t.text;
    s.onclick = () => lookupWord(t.text.replace(/[’']s$/, ''), sentenceAt(sourceText, t.start));
    el.srcView.append(s);
  }
}

function setSource(text, app) {
  sourceText = text; sourceApp = app ?? sourceApp;
  el.src.value = text;
  el.srcApp.textContent = sourceApp || '';
  el.srcApp.hidden = !sourceApp;
  renderSource();
}

function setMode(m) {
  mode = m;
  el.chip.hidden = false;
  el.chip.textContent = MODE_LABEL[m] || '翻译';
  el.chip.classList.toggle('dict', m !== 'translate');
  el.mode.textContent = m === 'dict' ? '切换为整句翻译' : '切换为词典';
  el.tr.classList.toggle('explain', m === 'explain');
}

function resetResult({ keepHits = false } = {}) {
  el.empty.hidden = true;
  el.result.hidden = false;
  el.err.hidden = true;
  $('#error-perm-actions').hidden = true;
  el.collected.hidden = true;
  if (!keepHits) el.hits.hidden = true;
  el.tr.textContent = '';
  el.tr.classList.remove('streaming', 'fade');
  el.copy.disabled = true;
  el.explain.disabled = true;
  el.copy.classList.remove('done');
  pending = '';
}

function flush() {
  raf = 0;
  if (!pending) return;
  el.tr.append(pending);
  pending = '';
}

function showError(msg) {
  el.skeleton.hidden = true;
  el.tr.classList.remove('streaming');
  el.err.hidden = false;
  el.err.textContent = msg;
  $('#error-perm-actions').hidden = !String(msg).includes('屏幕录制');
  el.status.textContent = '';
}

let lastHits = null;
function renderHits(hits) {
  lastHits = hits;
  el.hits.textContent = '';
  const chips = document.createElement('div');
  chips.className = 'chips';
  hits.slice(0, 8).forEach((h, i) => {
    const c = document.createElement('span');
    c.className = 'hit' + (h.encounters >= 3 ? ' hot' : '');
    c.style.animationDelay = i * 50 + 'ms';
    c.title = `第 ${h.encounters} 次遇见`;
    c.append(
      elem('b', '', h.word),
      elem('small', '', h.gloss),
      elem('span', 'n', h.encounters),
    );
    if (h.echoed) { c.classList.add('echoed'); c.title += ' · 顺便复习了一次'; }
    c.onclick = () => lookupWord(h.word, sentenceAt(sourceText, sourceText.toLowerCase().indexOf(h.word)));
    chips.append(c);
  });
  el.hits.append(chips);
  el.hits.hidden = false;
}

listen('glance', ({ payload: e }) => {
  if (e.id < current) return; // 过期事件
  switch (e.kind) {
    case 'recognizing':
      current = e.id; backState = null; el.back.hidden = true;
      stopSpeaking();
      showView('main');
      resetResult();
      el.skeleton.hidden = false;
      setSource('', '');
      el.status.textContent = '正在识别…';
      break;
    case 'source':
      current = e.id;
      stopSpeaking();
      showView('main');
      backState = null; el.back.hidden = true;
      resetResult();
      ocrMs = e.ocrMs;
      setSource(e.text, e.app);
      setMode(e.mode);
      el.skeleton.hidden = false;
      el.status.textContent = joinStatus(ocrMs ? `识别 ${ocrMs} ms` : null, '翻译中…');
      break;
    case 'hits':
      if (e.id === current) renderHits(e.hits);
      break;
    case 'collected':
      if (e.id !== current) return;
      known.add(e.word); renderSource();
      el.collected.textContent = '';
      if (e.isNew) {
        el.collected.textContent = '已收进遇见本';
      } else {
        el.collected.append('第 ', elem('b', '', e.encounters), ' 次遇见');
      }
      el.collected.classList.toggle('hot', !e.isNew && e.encounters >= 3);
      el.collected.hidden = false;
      break;
    case 'delta':
      if (e.id !== current) return;
      if (!el.skeleton.hidden) { el.skeleton.hidden = true; el.tr.classList.add('streaming'); }
      pending += e.text;
      if (!raf) raf = requestAnimationFrame(flush);
      break;
    case 'done':
      if (e.id !== current) return;
      flush();
      el.skeleton.hidden = true;
      el.tr.classList.remove('streaming');
      if (e.cached) el.tr.classList.add('fade');
      el.copy.disabled = !el.tr.textContent.trim();
      el.explain.disabled = mode === 'explain' || !sourceText.trim();
      el.status.textContent = joinStatus(
        ocrMs ? `识别 ${ocrMs} ms` : null,
        e.cached ? '缓存命中' : `${MODE_LABEL[mode]} ${e.ms} ms`,
      );
      el.status.title = [profileName, model].filter(Boolean).join(' · ');
      break;
    case 'error':
      current = e.id;
      showView('main');
      if (el.result.hidden) resetResult();
      showError(e.message);
      break;
  }
});

listen('open-settings', () => openSettings());
listen('open-lexicon', () => openLexicon());
listen('open-review', () => openReview());
listen('review-count', ({ payload }) => setDue(payload));

async function request(text, forceMode, context) {
  if (!text) return;
  resetResult({ keepHits: forceMode === 'explain' });
  ocrMs = 0;
  if (forceMode) setMode(forceMode);
  el.skeleton.hidden = false;
  el.status.textContent = `${MODE_LABEL[forceMode || mode]}中…`;
  current = await invoke('retranslate', { text, mode: forceMode ?? mode, context: context ?? null });
}

const retranslate = (forceMode) => {
  const text = (el.src.hidden ? sourceText : el.src.value).trim();
  if (!el.src.hidden) setSource(text);
  return request(text, forceMode);
};

function snapshot() {
  return { text: sourceText, app: sourceApp, tr: el.tr.textContent, mode, hits: el.hits.hidden ? null : lastHits };
}

// 点单词：带语境查词典，可一键返回整句
function lookupWord(word, context) {
  if (!backState && mode !== 'dict') backState = snapshot();
  el.back.hidden = !backState;
  setSource(word);
  setMode('dict');
  request(word, 'dict', context);
}

el.back.onclick = () => {
  if (!backState) return;
  const b = backState; backState = null; el.back.hidden = true;
  invoke('cancel');
  resetResult();
  setSource(b.text, b.app);
  setMode(b.mode);
  el.tr.textContent = b.tr; el.tr.classList.add('fade');
  if (b.hits) renderHits(b.hits); // 重新绑定点击（innerHTML 会丢掉事件）
  el.copy.disabled = !b.tr.trim(); el.explain.disabled = false;
  el.status.textContent = '';
};

function copyText(text, btn) {
  if (!text) return;
  const label = btn?.querySelector('span');
  const old = label?.textContent;
  invoke('copy', { text }).then(() => {
    if (!btn) return;
    btn.classList.add('done');
    if (label) label.textContent = '已复制';
    setTimeout(() => { btn.classList.remove('done'); if (label) label.textContent = old; }, 1200);
  }).catch(() => {
    if (label) label.textContent = '复制失败';
    setTimeout(() => { if (label) label.textContent = old; }, 1200);
  });
}

function toggleEdit(on = el.src.hidden) {
  el.src.hidden = !on; el.srcView.hidden = on; el.retr.hidden = !on;
  el.edit.textContent = on ? '完成' : '编辑';
  if (on) el.src.focus(); else setSource(el.src.value);
}

// ---------- 朗读：macOS 原生 speechSynthesis ----------
let speaking = false;
function syncSpeakBtn() {
  el.speak.classList.toggle('on', speaking);
  el.speak.textContent = speaking ? '停止' : '朗读';
  el.speak.setAttribute('aria-label', speaking ? '停止朗读' : '朗读原文');
}
function stopSpeaking() {
  if (window.speechSynthesis) window.speechSynthesis.cancel();
  speaking = false;
  syncSpeakBtn();
}
function speakSource() {
  if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) {
    el.status.textContent = '这台设备不支持朗读';
    return;
  }
  if (speaking) { stopSpeaking(); return; }
  const text = (el.src.hidden ? sourceText : el.src.value).trim();
  if (!text) { el.status.textContent = '没有可朗读的原文'; return; }
  const u = new SpeechSynthesisUtterance(text);
  u.lang = guessSpeechLang(text);
  const off = () => { speaking = false; syncSpeakBtn(); };
  u.onend = off; u.onerror = off;
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(u);
  speaking = true;
  syncSpeakBtn();
}
el.speak.onclick = speakSource;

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
    el.status.textContent = '先在原文里划出要收的词，或查一个单词/短语再收';
    return;
  }
  try {
    const e = await invoke('lexicon_add_manual', {
      word,
      gloss: el.tr.textContent.trim(),
      sentence: sourceText.trim(),
      app: sourceApp,
    });
    known.add(e.word);
    renderSource();
    el.collected.textContent = '已加入遇见本';
    el.collected.classList.remove('hot');
    el.collected.hidden = false;
  } catch (err) {
    el.status.textContent = String(err);
  }
};

const hideWindow = () => { stopSpeaking(); invoke('hide_window'); };

// ---------- 快捷方案切换：>1 个模型方案时出现在底栏 ----------
function renderProfileQuick() {
  el.profileQuick.hidden = profiles.length <= 1;
  el.profileQuick.textContent = '';
  for (const p of profiles) {
    const o = document.createElement('option');
    o.value = p.id;
    o.textContent = p.name || p.id;
    el.profileQuick.append(o);
  }
  el.profileQuick.value = activeProfileId;
}
el.profileQuick.onchange = async () => {
  const id = el.profileQuick.value;
  if (id === activeProfileId) return;
  try {
    const cfg = await invoke('switch_profile', { id });
    syncProfilesFromConfig(cfg);
    model = cfg.model;
    el.status.textContent = `已切换「${profileName}」`;
    el.status.title = [profileName, model].filter(Boolean).join(' · ');
    // 一键重译：切换方案后当前原文立刻用新方案再翻一遍
    if (sourceText.trim()) retranslate();
  } catch (err) {
    el.status.textContent = String(err);
    el.profileQuick.value = activeProfileId;
  }
};

// ---------- 按钮 ----------
$('#btn-capture').onclick = () => invoke('capture_now');
$('#btn-close').onclick = hideWindow;
$('#btn-lens').onclick = () => invoke('lens_toggle');
$('#btn-book').onclick = () => (el.lexicon.hidden ? openLexicon() : showView('main'));
el.pin.onclick = togglePin;
$('#btn-settings').onclick = () => (el.settings.hidden ? openSettings() : showView('main'));
el.copy.onclick = () => copyText(el.tr.textContent.trim(), el.copy);
el.explain.onclick = () => { if (!backState) backState = snapshot(); el.back.hidden = false; request(sourceText.trim(), 'explain'); };
$('#btn-copy-src').onclick = () => copyText(sourceText.trim());
el.retr.onclick = () => { toggleEdit(false); retranslate(); };
el.edit.onclick = () => toggleEdit();
el.mode.onclick = () => retranslate(mode === 'dict' ? 'translate' : 'dict');

function togglePin() {
  pinned = !pinned;
  el.pin.classList.toggle('on', pinned);
  el.pin.title = pinned ? '取消钉住 ⌘P' : '钉住窗口 ⌘P';
  invoke('set_pinned', { pinned });
}

// ---------- 快捷键 ----------
// 焦点在 input/textarea/select 里时，除 Esc 与 ⌘↩ 外快捷键全部让位（不抢输入语义）；
// Esc 走分层解析：弹层/编辑器 → 返回整句 → 回主视图 → 隐藏窗口，一层只退一步。
document.addEventListener('keydown', (e) => {
  const meta = e.metaKey || e.ctrlKey;
  const k = e.key.toLowerCase();
  if (shouldSuppressShortcut(document.activeElement?.tagName, e.key, meta)) return;
  // 回响视图内的单键操作：空格揭晓 / ←→ 翻遇见记录 / 1-4 评分
  if (curView === 'review' && !meta) {
    if (e.key === ' ' && !rvRevealed) { e.preventDefault(); reveal(); return; }
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && rvMode === 'cloze' && rvSights.length > 1) {
      e.preventDefault(); cycleSight(e.key === 'ArrowRight' ? 1 : -1); return;
    }
    if (rvRevealed) {
      const g = ECHO_GRADES.find((x) => x.key === e.key);
      if (g) { e.preventDefault(); grade(g.id); return; }
    }
  }
  if (e.key === 'Escape') {
    e.preventDefault();
    switch (resolveEscAction({
      editorOpen: !el.src.hidden,
      modalOpen: !el.restoreBar.hidden,
      view: curView,
      drilledDown: curView === 'main' && !!backState,
    })) {
      case 'close-overlay':
        if (!el.restoreBar.hidden) { pendingRestore = null; el.restoreBar.hidden = true; }
        else if (curView === 'report') openLexicon();
        else toggleEdit(false);
        break;
      case 'back-to-sentence': el.back.click(); break;
      case 'back-to-main': showView('main'); break;
      default: hideWindow();
    }
    return;
  }
  // 遇见本/历史列表：↑↓ 在条目间移动焦点，Enter 展开/收起
  if (curView === 'lexicon' && !meta && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    const items = [...el.lexList.querySelectorAll('.lex-item')];
    if (items.length) {
      e.preventDefault();
      const i = items.indexOf(document.activeElement);
      const next = i < 0
        ? (e.key === 'ArrowDown' ? 0 : items.length - 1)
        : (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[next].focus();
    }
    return;
  }
  if (curView === 'lexicon' && !meta && e.key === 'Enter' && document.activeElement?.classList?.contains('lex-item')) {
    e.preventDefault();
    document.activeElement.classList.toggle('open');
    return;
  }
  if (meta && e.key === 'Enter' && document.activeElement === el.src) {
    e.preventDefault(); toggleEdit(false); retranslate(); return;
  }
  if (!meta) return;
  // ⌘1 翻译结果 / ⌘2 遇见本 / ⌘3 回响复习 / ⌘4 历史记录
  const v = viewForShortcut(k);
  if (v) { e.preventDefault(); goView(v); return; }
  if (k === 'r') { e.preventDefault(); invoke('capture_now'); }
  else if (k === 'p') { e.preventDefault(); togglePin(); }
  else if (k === 'b') { e.preventDefault(); curView === 'lexicon' ? showView('main') : openLexicon(); }
  else if (k === 'e') { e.preventDefault(); if (!el.explain.disabled) el.explain.click(); }
  else if (k === 's') { e.preventDefault(); if (curView === 'main') speakSource(); }
  else if (e.key === ',') { e.preventDefault(); openSettings(); }
  else if (k === 'c') {
    // 没有选中文字时，⌘C 直接复制整段译文
    const sel = window.getSelection()?.toString();
    if (!sel && !el.copy.disabled) { e.preventDefault(); copyText(el.tr.textContent.trim(), el.copy); }
  } else if (k === 'f' && curView === 'lexicon') { e.preventDefault(); el.lexSearch.focus(); }
});

// ---------- 视图 ----------
function showView(v) {
  curView = v;
  for (const k of ['main', 'settings', 'lexicon', 'review', 'report']) el[k].hidden = v !== k;
  $('#btn-book').classList.toggle('on', v === 'lexicon');
}

// ⌘1-4 / ⌘, 直达视图：⌘2 遇见本词条、⌘4 直达历史页签
function goView(v) {
  if (v === 'lexicon') { setLexTab('words'); openLexicon(); }
  else if (v === 'history') { setLexTab('history'); openLexicon(); }
  else if (v === 'review') openReview();
  else if (v === 'settings') openSettings();
  else showView('main');
}

// ---------- 首次运行引导 ----------
// 没配 Key（非本机端点）或缺屏幕录制权限 → 结果区空着时亮出两步卡
function renderEmpty() {
  const showOnb = (needsSetup || screenPerm === false) && el.result.hidden;
  el.onboarding.hidden = !showOnb;
  el.emptyDefault.hidden = showOnb;
  $('#onb-key-tag').hidden = needsSetup;
  $('#onb-settings').hidden = !needsSetup;
}

// 把 "CommandOrControl+Shift+1" 画成一排 kbd
function renderOnbHotkey() {
  el.onbHotkey.textContent = '';
  for (const g of hotkeyGlyphs(captureHotkey)) el.onbHotkey.append(elem('kbd', '', g));
}

// ---------- 屏幕录制权限：引导卡与诊断面板共用一份实时状态 ----------
function renderPermission() {
  const p = screenPermissionStatus(screenPerm);
  for (const t of [$('#onb-perm'), $('#diag-perm'), $('#top-perm')]) {
    t.textContent = p.label;
    t.classList.toggle('ok', p.ok === true);
    t.classList.toggle('bad', p.ok === false);
  }
  // 只有「未授权」时才亮出直达系统设置的按钮
  $('#onb-perm-actions').hidden = p.ok !== false;
  $('#onb-perm-open').hidden = p.ok !== false;
  $('#onb-perm-reveal').hidden = p.ok !== false;
  $('#onb-perm-tip').hidden = p.ok !== false;
  $('#btn-open-perm').hidden = p.ok !== false;
  $('#btn-reveal-app').hidden = p.ok !== false;
  $('#settings-perm-banner').hidden = p.ok !== false;
  renderEmpty();
}

async function refreshPermission() {
  try { screenPerm = await invoke('check_screen_permission'); } catch { screenPerm = null; }
  renderPermission();
}

const openPermSettings = () => invoke('open_screen_permission_settings');
$('#onb-perm-open').onclick = () => openPermSettings().catch(() => {});
$('#btn-top-open-perm').onclick = () => openPermSettings().catch(() => {});
$('#btn-err-open-perm').onclick = () => openPermSettings().catch(() => {});
const revealApp = () => invoke('reveal_app_in_finder').catch(() => {});
for (const b of [$('#onb-perm-reveal'), $('#btn-top-reveal-app'), $('#btn-reveal-app'), $('#btn-err-reveal-app')]) {
  b.onclick = revealApp;
}
$('#btn-open-perm').onclick = async () => {
  try { await openPermSettings(); say('已打开系统设置，授权后请重启 Glance', 'ok'); }
  catch (err) { say(String(err), 'err'); }
};
$('#onb-settings').onclick = () => openSettings();

// ---------- 遇见本 ----------
let lexEntries = [];
function highlight(sentence, word) {
  const frag = document.createDocumentFragment();
  const r = wordRangeIn(sentence, word);
  if (!r) { frag.append(sentence); return frag; }
  const m = document.createElement('mark'); m.textContent = sentence.slice(r[0], r[1]);
  frag.append(sentence.slice(0, r[0]), m, sentence.slice(r[1]));
  return frag;
}

let lexTab = 'words', histEntries = [];
let lexFilter = 'all', lexTag = '', lexSort = 'recent', lexReopen = null, pendingRestore = null;
let histFilter = 'all';   // 历史筛选：all | pinned | dict(查词) | translate(句译)
let histClearTimer = 0;   // 「清空未固定历史」两段确认：非 0 = 已第一次点击待确认
// 切换 遇见本/历史 页签；render=true 时顺带重取历史并重绘（⌘4 直达历史走这里）
async function setLexTab(tab, { render = false } = {}) {
  lexTab = tab;
  document.querySelectorAll('.seg button').forEach((x) => x.classList.toggle('on', x.dataset.tab === tab));
  if (render) {
    if (lexTab === 'history') histEntries = await invoke('history_list');
    renderLexicon();
  }
}
document.querySelectorAll('.seg button').forEach((b) => (b.onclick = () => setLexTab(b.dataset.tab, { render: true })));

// 筛选胶囊 / 标签下拉 / 排序下拉
document.querySelectorAll('#lex-filters .fpill').forEach((b) => (b.onclick = () => {
  lexFilter = b.dataset.filter;
  document.querySelectorAll('#lex-filters .fpill').forEach((x) => x.classList.toggle('on', x === b));
  renderLexicon();
}));
el.lexSort.onchange = () => { lexSort = el.lexSort.value; renderLexicon(); };
el.lexTag.onchange = () => { lexTag = el.lexTag.value; renderLexicon(); };

function rebuildTagFilter() {
  const tags = lexiconAllTags(lexEntries);
  el.lexTag.hidden = !tags.length;
  el.lexTag.textContent = '';
  el.lexTag.append(new Option('全部标签', ''));
  for (const t of tags) el.lexTag.append(new Option(`#${t}`, t));
  el.lexTag.value = tags.includes(lexTag) ? lexTag : '';
  if (!tags.includes(lexTag)) lexTag = '';
}

// 历史筛选胶囊
document.querySelectorAll('#hist-filters .fpill').forEach((b) => (b.onclick = () => {
  histFilter = b.dataset.hfilter;
  document.querySelectorAll('#hist-filters .fpill').forEach((x) => x.classList.toggle('on', x === b));
  renderHistory();
}));

// 「清空未固定历史」两段确认：第一次点变「确认清空？」，4 秒不点就恢复原样
function disarmHistClear() {
  if (histClearTimer) { clearTimeout(histClearTimer); histClearTimer = 0; }
  el.histClear.textContent = '清空未固定历史';
  el.histClear.classList.remove('arm');
  el.histClear.setAttribute('aria-label', '清空未固定的历史记录');
}
el.histClear.onclick = async () => {
  if (!histClearTimer) {
    el.histClear.textContent = '确认清空？';
    el.histClear.classList.add('arm');
    el.histClear.setAttribute('aria-label', '确认清空未固定的历史记录');
    histClearTimer = setTimeout(disarmHistClear, 4000);
    return;
  }
  disarmHistClear();
  try {
    const removed = await invoke('history_clear', { keepPinned: true });
    histEntries = await invoke('history_list');
    renderHistory();
    el.lexStats.textContent = `已清空 ${removed} 条未固定记录`;
  } catch (err) { el.lexStats.textContent = String(err); }
};

function renderHistory() {
  const list = filterHistory(histEntries, { query: el.lexSearch.value, filter: histFilter });
  el.lexEmpty.hidden = true;
  el.lexList.textContent = '';
  if (!histEntries.length) { el.lexStats.textContent = '还没有翻译记录'; return; }
  const pinnedN = histEntries.filter((h) => h.pinned).length;
  el.lexStats.textContent = `最近 ${histEntries.length} 条 · 只保存在本机` + (pinnedN ? ` · ${pinnedN} 条固定` : '');
  if (!list.length) { el.lexStats.textContent = '没有匹配的记录'; return; }
  for (const h of list) {
    const item = document.createElement('div');
    item.className = 'lex-item hist-item' + (h.pinned ? ' pinned' : '');
    item.tabIndex = 0; // ↑↓ 键盘导航可落焦
    const meta = elem('div', 'meta');
    const metaTxt = elem('span', 'txt', joinStatus(MODE_LABEL[h.mode] || h.mode, h.app, ago(h.ts)));
    const acts = elem('span', 'h-acts');
    const pinBtn = elem('button', 'h-act', h.pinned ? '取消固定' : '固定');
    pinBtn.setAttribute('aria-label', h.pinned ? '取消固定这条记录' : '固定这条记录');
    pinBtn.onclick = async (ev) => {
      ev.stopPropagation();
      try {
        h.pinned = await invoke('history_toggle_pin', { id: h.id });
        histEntries = await invoke('history_list'); // 固定后顺序可能变化
        renderHistory();
      } catch (err) { el.lexStats.textContent = String(err); }
    };
    const delBtn = elem('button', 'h-act', '删除');
    delBtn.setAttribute('aria-label', '删除这条记录');
    delBtn.onclick = async (ev) => {
      ev.stopPropagation();
      try {
        await invoke('history_delete', { id: h.id });
        histEntries = histEntries.filter((x) => x.id !== h.id);
        renderHistory();
      } catch (err) { el.lexStats.textContent = String(err); }
    };
    acts.append(pinBtn, delBtn);
    meta.append(metaTxt, acts);
    item.append(
      elem('div', 'src', h.source),
      elem('div', 'res', h.result),
      meta,
    );
    item.onclick = () => item.classList.toggle('open');
    item.ondblclick = () => { showView('main'); resetResult(); setSource(h.source, h.app); setMode(h.mode === 'subtitle' ? 'translate' : h.mode);
      el.tr.textContent = h.result; el.copy.disabled = false; el.explain.disabled = false; el.status.textContent = ago(h.ts); };
    el.lexList.append(item);
  }
}

async function deleteEntry(word) {
  await invoke('lexicon_delete', { word });
  known.delete(word);
  lexEntries = lexEntries.filter((x) => x.word !== word);
  renderLexicon();
}

function renderLexicon() {
  if (lexTab === 'history') {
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
  const list = lexiconSortEntries(
    lexiconFilterEntries(lexEntries, {
      query: el.lexSearch.value, filter: lexFilter, tag: lexTag,
    }),
    lexSort,
  );
  const total = lexEntries.length;
  const friends = lexEntries.filter((e) => e.encounters >= 3).length;
  const starred = lexEntries.filter((e) => e.starred).length;
  const archived = lexEntries.filter((e) => e.archived).length;
  const weekAgo = Date.now() / 1000 - 7 * 86400;
  const week = lexEntries.filter((e) => e.last_seen >= weekAgo).length;
  el.lexStats.textContent = '';
  if (total) {
    const seg = (num, label) => el.lexStats.append(elem('b', '', num), label);
    seg(total, ' 个词 · 本周遇见 ');
    seg(week, ' 个 · ');
    seg(friends, ' 个老朋友（遇见 ≥3 次）');
    if (starred) { el.lexStats.append(' · '); seg(starred, ' 星标'); }
    if (archived) { el.lexStats.append(' · '); seg(archived, ' 已归档'); }
  }
  el.lexEmpty.hidden = total > 0;
  el.lexList.textContent = '';
  for (const e of list) {
    const item = document.createElement('div');
    item.className = 'lex-item' + (e.archived ? ' archived' : '');
    item.tabIndex = 0; // ↑↓ 键盘导航可落焦，Enter 展开
    item.dataset.word = e.word;
    // 词条卡片结构（等价原 innerHTML 模板）：全部用 DOM 构造，杜绝注入面
    {
      const row1 = elem('div', 'row1');
      row1.append(elem('span', 'star'), elem('span', 'word'), elem('span', 'gloss'), elem('span', 'count'));
      const edit = elem('div', 'edit');
      const glossLabel = document.createElement('label');
      const eGloss = elem('input', 'e-gloss');
      eGloss.maxLength = 60; eGloss.spellcheck = false;
      glossLabel.append('释义', eGloss);
      const noteLabel = document.createElement('label');
      const eNote = document.createElement('textarea');
      eNote.className = 'e-note'; eNote.rows = 2; eNote.maxLength = 500; eNote.placeholder = '你的助记、联想……';
      noteLabel.append('笔记', eNote);
      const tagsLabel = document.createElement('label');
      const eTags = elem('input', 'e-tags');
      eTags.placeholder = '逗号分隔，最多 10 个'; eTags.spellcheck = false;
      tagsLabel.append('标签', eTags);
      const actions = elem('div', 'edit-actions');
      actions.append(
        elem('button', 'e-star ghost', '星标'),
        elem('button', 'e-arch ghost', '归档'),
        elem('button', 'e-del ghost', '删除'),
        elem('span', 'spacer'),
        elem('button', 'e-save ghost primary', '保存'),
      );
      edit.append(glossLabel, noteLabel, tagsLabel, actions);
      const del = elem('button', 'del', '✕');
      del.title = '移出遇见本';
      del.setAttribute('aria-label', `把 ${e.word} 移出遇见本`);
      item.append(row1, elem('div', 'tagrow'), elem('div', 'ctx'), elem('div', 'def'), elem('div', 'sightings'), edit, del);
    }
    const starEl = item.querySelector('.star');
    const syncFlags = () => {
      starEl.textContent = e.starred ? '★' : '';
      starEl.classList.toggle('on', !!e.starred);
      item.classList.toggle('archived', !!e.archived);
      item.querySelector('.e-star').textContent = e.starred ? '取消星标' : '星标';
      item.querySelector('.e-arch').textContent = e.archived ? '取消归档' : '归档';
      item.querySelector('.e-arch').classList.toggle('warn', !e.archived);
    };
    item.querySelector('.word').textContent = e.word;
    item.querySelector('.gloss').textContent = e.gloss;
    const tagrow = item.querySelector('.tagrow');
    for (const t of e.tags || []) {
      const chip = document.createElement('span');
      chip.className = 'tagchip';
      chip.textContent = `#${t}`;
      chip.title = '点一下按这个标签筛选';
      chip.onclick = (ev) => { ev.stopPropagation(); lexTag = t; rebuildTagFilter(); renderLexicon(); };
      tagrow.append(chip);
    }
    if (e.archived) {
      const chip = document.createElement('span');
      chip.className = 'tagchip arch';
      chip.textContent = '已归档';
      tagrow.append(chip);
    }
    const c = item.querySelector('.count');
    c.textContent = `遇见 ${e.encounters} 次 · ${ago(e.last_seen)}`;
    if (e.encounters >= 3) c.classList.add('hot');
    const st = document.createElement('span');
    st.className = 'stage';
    st.title = e.stage >= 8 ? '已掌握' : `回响进度 ${e.stage}/8`;
    for (let i = 0; i < 8; i++) { const d = document.createElement('i'); if (i < e.stage) d.className = 'on'; st.append(d); }
    item.querySelector('.word').after(st);
    const last = e.sightings.at(-1);
    if (last) {
      const ctx = item.querySelector('.ctx');
      ctx.append(highlight(last.sentence, e.word));
      if (last.app) ctx.append(`  — ${last.app}`);
    }
    item.querySelector('.def').textContent = e.definition;
    const sg = item.querySelector('.sightings');
    e.sightings.slice().reverse().forEach((s) => {
      const d = document.createElement('div');
      d.append('“', highlight(s.sentence, e.word), `”  ${s.app ? s.app + ' · ' : ''}${ago(s.ts)}`);
      sg.append(d);
    });
    // 编辑器：释义 / 笔记 / 标签 + 星标 / 归档 / 删除 / 保存
    item.querySelector('.e-gloss').value = e.gloss;
    item.querySelector('.e-note').value = e.note || '';
    item.querySelector('.e-tags').value = (e.tags || []).join(', ');
    syncFlags();
    item.querySelector('.e-star').onclick = async () => {
      try { Object.assign(e, await invoke('lexicon_toggle_star', { word: e.word })); syncFlags(); }
      catch (err) { el.lexStats.textContent = String(err); }
    };
    item.querySelector('.e-arch').onclick = async () => {
      try { Object.assign(e, await invoke('lexicon_toggle_archive', { word: e.word })); syncFlags(); }
      catch (err) { el.lexStats.textContent = String(err); }
    };
    item.querySelector('.e-del').onclick = () => deleteEntry(e.word);
    item.querySelector('.e-save').onclick = async () => {
      try {
        const u = await invoke('lexicon_update', {
          word: e.word,
          gloss: item.querySelector('.e-gloss').value,
          note: item.querySelector('.e-note').value,
          tags: parseTagsInput(item.querySelector('.e-tags').value),
          starred: e.starred,
          archived: e.archived,
        });
        Object.assign(e, u);
        lexReopen = e.word;
        renderLexicon();
      } catch (err) { el.lexStats.textContent = String(err); }
    };
    item.onclick = (ev) => {
      if (!ev.target.closest('.del, .edit') && !window.getSelection()?.toString()) item.classList.toggle('open');
    };
    item.querySelector('.del').onclick = () => deleteEntry(e.word);
    if (e.word === lexReopen) { item.classList.add('open'); lexReopen = null; }
    el.lexList.append(item);
  }
}

async function openLexicon() {
  lexEntries = await invoke('lexicon_list');
  if (lexTab === 'history') histEntries = await invoke('history_list');
  showView('lexicon');
  renderLexicon();
}
el.lexSearch.oninput = renderLexicon;

// ---------- 回响：用你亲眼见过的句子复习 ----------
let dueCount = 0;
function setDue(n) {
  dueCount = n;
  const b = $('#due-badge');
  b.hidden = !n; b.textContent = n > 99 ? '99+' : String(n);
  const banner = $('#due-banner');
  banner.hidden = !n;
  banner.textContent = '';
  banner.append(elem('b', '', n), ` 个词在等你回响 · 约 ${Math.max(1, Math.round(n * 0.15))} 分钟`);
  $('#lex-review').textContent = n ? `回响 ${n}` : '回响';
}
$('#due-banner').onclick = () => openReview();
$('#lex-review').onclick = () => openReview();

// ---------- 回响 v2：SM-2 四档评分 · 连续天数 · 双模式 ----------
let rvQueue = [], rvIndex = 0, rvRevealed = false, rvStats = { ok: 0, miss: 0 }, rvCur = null;
let rvMode = 'cloze';   // 出题方式：cloze 原句挖空 / recall 看释义想词
let rvSights = [];      // 当前卡可用于挖空的遇见记录
let rvSightIdx = 0;
let rvEcho = { today_reviewed: 0, daily_goal: 15, current_streak: 0, best_streak: 0 };
const GOAL_STEPS = [10, 15, 20, 30];

async function openReview() {
  rvQueue = await invoke('lexicon_due');
  try { rvEcho = await invoke('echo_stats'); } catch { /* 忽略统计失败 */ }
  rvIndex = 0; rvStats = { ok: 0, miss: 0 };
  $('#rv-mode').textContent = echoModeLabel(nextEchoMode(rvMode));
  showView('review');
  nextCard();
}

// 顶栏：进度文本 + 进度条 + 今日目标/连续天数胶囊
function renderRvTop() {
  const n = rvQueue.length;
  $('#rv-progress').textContent = n ? `${Math.min(rvIndex + 1, n)} / ${n}` : '';
  const pct = n ? Math.round(rvIndex * 100 / n) : 0;
  $('#rv-bar').firstElementChild.style.width = `${rvIndex >= n && n ? 100 : pct}%`;
  $('#rv-stats').textContent = `今日 ${rvEcho.today_reviewed}/${rvEcho.daily_goal} · 连续 ${rvEcho.current_streak} 天`;
}

// 只重画题干：翻页遇见记录时不动答案区（揭晓后换句也保持揭晓状态）
function renderPrompt() {
  const prompt = $('#rv-prompt');
  prompt.textContent = '';
  const nav = $('#rv-nav');
  if (rvMode === 'recall') {
    // 看释义想词：题干是释义，答案是词
    const mean = document.createElement('span');
    mean.className = 'meaning';
    mean.textContent = rvCur.gloss || rvCur.definition.split('\n').slice(1).join(' ').slice(0, 90) || rvCur.word;
    const hint = document.createElement('span');
    hint.className = 'hint';
    hint.textContent = '这是哪个词？';
    prompt.append(mean, hint);
    $('#rv-where').textContent = `${ago(rvCur.added)}查过 · 共遇见 ${rvCur.encounters} 次`;
    nav.hidden = true;
    return;
  }
  const s = rvSights.length ? rvSights[rvSightIdx] : null;
  const parts = s && clozeOf(s.sentence, rvCur.word);
  if (parts) {
    const blank = document.createElement('span');
    blank.className = 'blank' + (rvRevealed ? ' filled' : '');
    blank.textContent = parts[1];
    const hint = document.createElement('span');
    hint.className = 'hint';
    hint.textContent = `提示：${rvCur.gloss || '想想这里是哪个词'}`;
    prompt.append(parts[0], blank, parts[2], hint);
    $('#rv-where').textContent = `你${ago(s.ts)}在 ${s.app || '屏幕上'} 遇见过这句话 · 共遇见 ${rvCur.encounters} 次`;
    nav.hidden = rvSights.length < 2;
    $('#rv-pos').textContent = `${rvSightIdx + 1}/${rvSights.length}`;
  } else {
    // 没有可挖空的句子：看词想意思
    prompt.append(elem('b', '', rvCur.word), elem('span', 'hint', '它是什么意思？'));
    $('#rv-where').textContent = `${ago(rvCur.added)}查过 · 共遇见 ${rvCur.encounters} 次`;
    nav.hidden = true;
  }
}

function nextCard() {
  const done = $('#rv-done');
  rvRevealed = false;
  renderRvTop();
  if (rvIndex >= rvQueue.length) {
    $('#rv-card').hidden = true;
    document.querySelector('.review .rv-actions').hidden = true;
    done.hidden = false;
    const n = rvStats.ok + rvStats.miss;
    const pct = n ? Math.round(rvStats.ok * 100 / n) : 0;
    done.textContent = '';
    if (n) {
      const big = elem('p', 'big');
      big.append(String(pct), elem('small', '', '%'));
      const sub = elem('p', 'sub');
      sub.append(
        `记得 ${rvStats.ok} 个 · 再练 ${rvStats.miss} 个`,
        document.createElement('br'),
        `今日 ${rvEcho.today_reviewed}/${rvEcho.daily_goal} · 连续 ${rvEcho.current_streak} 天`,
      );
      done.append(big, elem('p', '', '这一轮回响完成'), sub);
    } else {
      const sub = elem('p', 'sub');
      sub.append(
        '新词先等 1 天再回来，之后按「忘了 / 模糊 / 记得 / 很简单」排下次见面。',
        document.createElement('br'),
        '在屏幕上真实遇见它们，也算一次复习。',
      );
      done.append(elem('p', 'big', '0'), elem('p', '', '现在没有要回响的词'), sub);
    }
    return;
  }
  done.hidden = true;
  $('#rv-card').hidden = false;
  document.querySelector('.review .rv-actions').hidden = false;
  rvCur = rvQueue[rvIndex];
  rvSights = (rvCur.sightings || []).filter((s) => clozeOf(s.sentence, rvCur.word));
  rvSightIdx = Math.max(0, rvSights.length - 1); // 默认最新一句
  $('#rv-answer').hidden = true;
  $('#rv-show').hidden = false;
  $('#rv-grades').hidden = true;
  renderPrompt();
}

// 翻遇见记录：cloze 模式、多句时可用（←/→ 同效）
function cycleSight(d) {
  if (rvMode !== 'cloze' || rvSights.length < 2) return;
  rvSightIdx = (rvSightIdx + d + rvSights.length) % rvSights.length;
  renderPrompt();
}

function reveal() {
  if (!rvCur || rvRevealed) return;
  rvRevealed = true;
  document.querySelector('#rv-prompt .blank')?.classList.add('filled');
  $('#rv-word').textContent = rvCur.word;
  $('#rv-gloss').textContent = rvCur.gloss;
  $('#rv-def').textContent = rvCur.definition.split('\n').slice(1).join('\n').trim();
  $('#rv-answer').hidden = false;
  $('#rv-show').hidden = true;
  const grades = $('#rv-grades');
  grades.hidden = false;
  // 评分按钮下标 = 各自的下次间隔：优先后端预览，失败退回本地镜像计算
  (async () => {
    let pv;
    try { pv = await invoke('echo_preview', { word: rvCur.word }); }
    catch { pv = previewIntervals(rvCur); }
    grades.querySelectorAll('.rv-grade').forEach((b) => {
      b.querySelector('small').textContent = formatIntervalDays(pv?.[b.dataset.grade]);
    });
  })();
}

async function grade(g) {
  if (!rvCur || !rvRevealed) return;
  rvRevealed = false;
  g === 'again' ? rvStats.miss++ : rvStats.ok++;
  try { rvEcho = await invoke('echo_review_grade', { word: rvCur.word, grade: g }); }
  catch { await invoke('lexicon_review', { word: rvCur.word, remembered: g !== 'again' }).catch(() => {}); }
  rvIndex++;
  nextCard();
}

$('#rv-show').onclick = reveal;
$('#rv-prev').onclick = () => cycleSight(-1);
$('#rv-next').onclick = () => cycleSight(1);
$('#rv-mode').onclick = () => {
  rvMode = nextEchoMode(rvMode);
  $('#rv-mode').textContent = echoModeLabel(nextEchoMode(rvMode));
  if (rvCur) renderPrompt();
};
// 点统计胶囊切换每日目标（10 → 15 → 20 → 30 循环）
$('#rv-stats').onclick = async () => {
  const i = GOAL_STEPS.indexOf(rvEcho.daily_goal);
  const next = GOAL_STEPS[(i + 1) % GOAL_STEPS.length];
  try { rvEcho = await invoke('echo_set_goal', { goal: next }); renderRvTop(); } catch { /* 忽略 */ }
};
document.querySelectorAll('.rv-grade').forEach((b) => (b.onclick = () => grade(b.dataset.grade)));
$('#rv-quit').onclick = () => openLexicon();

// ---------- 遇见周报 v2：连续天数 / 掌握分布 / 来源应用 · 浅深双主题 ----------
let reportData = '', reportTheme = 'dark', weeklyData = null;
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
  t.stops.forEach((col, i) => g.addColorStop(i * 0.55, col));
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  const glow = (cx, cy, r, col) => { const rg = x.createRadialGradient(cx, cy, 0, cx, cy, r); rg.addColorStop(0, col); rg.addColorStop(1, 'transparent'); x.fillStyle = rg; x.fillRect(0, 0, W, H); };
  glow(920, 140, 560, t.glow[0]); glow(100, 1320, 620, t.glow[1]);

  x.fillStyle = t.sub; x.font = font(500, 30); x.fillText(`遇见周报 · ${today()}`, 90, 140);
  x.fillStyle = t.fg; x.font = font(700, 76); x.fillText('这周我在屏幕上', 90, 258);
  const tg = x.createLinearGradient(90, 0, 990, 0); tg.addColorStop(0, t.grad[0]); tg.addColorStop(1, t.grad[1]);
  x.fillStyle = tg; x.fillText(`遇见了 ${w.week_words} 个英文词`, 90, 356);

  // 连续天数徽章
  x.font = font(700, 30);
  const streakTxt = `连续 ${w.current_streak} 天 · 最长 ${w.best_streak} 天`;
  const sw = x.measureText(streakTxt).width;
  x.fillStyle = t.badgeBg;
  x.beginPath(); x.roundRect(90, 392, sw + 64, 50, 25); x.fill();
  x.fillStyle = t.accent; x.fillText(streakTxt, 122, 426);

  x.fillStyle = t.sub; x.font = font(400, 32);
  x.fillText(`重逢 ${w.reunions} 次 · 新认识 ${w.fresh} 个 · 复习 ${w.reviews_week} 次`, 90, 494);
  const apps = (w.top_apps || []).map((a) => a.app);
  if (apps.length) x.fillText(`大多在 ${apps.join('、')} 里`, 90, 538);

  // 掌握分布条：已掌握 / 学习中 / 新遇见
  let y = 592;
  x.font = font(600, 30); x.fillStyle = t.faint; x.fillText('掌握情况', 90, y); y += 18;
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
  const legend = [[`已掌握 ${w.mastered}`, t.mastered], [`学习中 ${w.learning}`, t.learning], [`新遇见 ${w.new}`, t.fresh]];
  let lx = 90;
  for (const [txt, col] of legend) {
    x.fillStyle = col; x.beginPath(); x.roundRect(lx, y - 18, 16, 16, 8); x.fill();
    x.fillStyle = t.sub; x.fillText(txt, lx + 24, y);
    lx += x.measureText(txt).width + 66;
  }

  y += 76;
  x.font = font(600, 30); x.fillStyle = t.faint; x.fillText('本周最常遇见', 90, y); y += 34;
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
    x.font = font(400, 34); x.fillStyle = t.sub; x.fillText('这周还没有遇见生词，去读点英文吧', 90, y + 60);
  }

  x.fillStyle = themeName === 'light' ? 'rgba(16,17,20,.85)' : 'rgba(255,255,255,.85)';
  x.font = font(700, 34); x.fillText('Glance 瞥译', 90, H - 110);
  x.fillStyle = t.faint; x.font = font(400, 26);
  x.fillText('看懂此刻，记住遇见 · 单词是在真实生活里重逢记住的', 90, H - 66);
  return c.toDataURL('image/png');
}
function renderReport() {
  if (!weeklyData) return;
  reportData = buildReport(weeklyData, reportTheme);
  $('#report-img').src = reportData;
}
$('#lex-report').onclick = async () => {
  try { weeklyData = await invoke('weekly_stats'); }
  catch (err) { sayLex(`生成周报失败：${err}`); return; }
  renderReport();
  $('#report-msg').textContent = '';
  showView('report');
};
// 浅色 / 深色：立即重绘画布，保存/复制的就是当前配色
$('#report-theme').onclick = () => {
  reportTheme = reportTheme === 'dark' ? 'light' : 'dark';
  $('#report-theme').textContent = reportTheme === 'dark' ? '浅色' : '深色';
  renderReport();
};
$('#report-back').onclick = () => openLexicon();
$('#report-save').onclick = async () => {
  try {
    const r = await invoke('save_report', { pngBase64: reportData, date: today() });
    $('#report-msg').textContent = r.copied
      ? `已保存到 ${r.path}，图片也已复制，可以直接粘贴发出去`
      : `已保存到 ${r.path}，但复制到剪贴板失败了，可以在 Finder 里手动复制`;
  } catch (err) { $('#report-msg').textContent = String(err); }
};
const sayLex = (msg) => { el.lexStats.textContent = msg; };
$('#lex-export').onclick = async () => {
  try { sayLex(`已导出到 ${await invoke('lexicon_export')}`); }
  catch (err) { sayLex(String(err)); }
};
$('#lex-export-tsv').onclick = async () => {
  try { sayLex(`已导出到 ${await invoke('lexicon_export_tsv')}`); }
  catch (err) { sayLex(String(err)); }
};
$('#lex-backup').onclick = async () => {
  try { sayLex(`备份已保存到 ${await invoke('export_backup')}`); }
  catch (err) { sayLex(String(err)); }
};
// 恢复备份：隐藏 file input 选 JSON → 合并/覆盖二选一 → 导入
$('#lex-restore').onclick = () => el.restoreFile.click();
el.restoreFile.addEventListener('change', async (ev) => {
  const f = ev.target.files && ev.target.files[0];
  ev.target.value = '';
  if (!f) return;
  try {
    pendingRestore = await f.text();
    el.restoreBar.hidden = false;
  } catch (err) {
    sayLex(`读取文件失败：${err}`);
  }
});
$('#restore-cancel').onclick = () => { pendingRestore = null; el.restoreBar.hidden = true; };
const doRestore = async (merge) => {
  if (pendingRestore == null) return;
  const json = pendingRestore;
  pendingRestore = null;
  el.restoreBar.hidden = true;
  try {
    const r = await invoke('import_backup', { jsonContent: json, merge });
    await openLexicon();
    sayLex(`备份已${merge ? '合并' : '覆盖'}恢复：词条新增 ${r.lexiconAdded} · 更新 ${r.lexiconUpdated} · 历史 +${r.historyAdded} 条`);
  } catch (err) { sayLex(String(err)); }
};
$('#restore-merge').onclick = () => doRestore(true);
$('#restore-replace').onclick = () => doRestore(false);

// ---------- 设置 ----------
function applyConfigToForm(cfg) {
  for (const [k, v] of Object.entries(cfg)) {
    const input = el.form.elements[k];
    if (!input) continue;
    if (input.type === 'checkbox') input.checked = !!v;
    else input.value = Array.isArray(v) ? (v[0] ?? '') : v;
  }
}

const activeProfile = () => profiles.find((p) => p.id === activeProfileId);

function rebuildProfileSelect() {
  const sel = $('#profile-select');
  sel.textContent = '';
  for (const p of profiles) {
    const o = document.createElement('option');
    o.value = p.id;
    o.textContent = p.name || p.id;
    sel.append(o);
  }
  sel.value = activeProfileId;
  $('#btn-profile-del').disabled = profiles.length <= 1;
}

// 后端返回的 profiles 里没有 api_key：保留本地已知的 Key，
// 激活方案的 Key 由顶层 api_key 字段带回来。
// keepLocalEdits：切换/删除时保留其它方案里还没保存的编辑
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
  profileName = act?.name || '';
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

function updateKeyHint() {
  $('#key-hint').textContent = isLocalEndpoint(el.form.elements.base_url.value)
    ? '本机端点（Ollama 等）可留空，远程 Key 存在 macOS 钥匙串'
    : '保存在 macOS 钥匙串';
}

async function persistConfig() {
  const cfg = readForm();
  const bad = validateSettings({
    base_url: cfg.base_url, model: cfg.model, temperature: el.form.elements.temperature.value,
    hotkeys: [cfg.hotkey_capture, cfg.hotkey_clipboard, cfg.hotkey_lens],
  });
  if (bad) { say(bad, 'err'); return false; }
  try {
    await invoke('save_config', { config: cfg });
    model = cfg.model;
    profileName = activeProfile()?.name || '';
    // 表单空 Key 可能已被后端用钥匙串旧值回填：以 get_config 的实际状态判定引导卡
    const fresh = await invoke('get_config');
    needsSetup = !fresh.api_key && !isLocalEndpoint(fresh.base_url);
    captureHotkey = fresh.hotkey_capture || captureHotkey;
    renderOnbHotkey();
    renderEmpty();
    return true;
  } catch (err) {
    say(String(err), 'err');
    return false;
  }
}

$('#profile-select').onchange = async (e) => {
  const id = e.target.value;
  if (id === activeProfileId) return;
  captureFormIntoProfile(); // 未保存的编辑留给旧方案
  try {
    const cfg = await invoke('switch_profile', { id });
    syncProfilesFromConfig(cfg, { keepLocalEdits: true });
    applyConfigToForm(cfg);
    updateKeyHint();
    say(`已切换到「${activeProfile()?.name || id}」`, 'ok');
  } catch (err) {
    say(String(err), 'err');
    rebuildProfileSelect();
  }
};

$('#btn-profile-new').onclick = async () => {
  captureFormIntoProfile();
  const f = el.form.elements;
  // 新方案默认克隆当前表单，点下方预设可一键改填
  profiles.push({
    id: newProfileId(),
    name: `方案 ${profiles.length + 1}`,
    base_url: f.base_url.value.trim(),
    model: f.model.value.trim(),
    temperature: parseTemperature(f.temperature.value),
    api_key: f.api_key.value.trim(),
  });
  const prev = activeProfileId;
  activeProfileId = profiles.at(-1).id;
  if (await persistConfig()) {
    rebuildProfileSelect();
    say(`已新建「${activeProfile()?.name}」，点预设可快速填入接口`, 'ok');
  } else {
    profiles.pop();
    activeProfileId = prev;
    rebuildProfileSelect();
  }
};

$('#btn-profile-del').onclick = async () => {
  if (profiles.length <= 1) return;
  const name = activeProfile()?.name || activeProfileId;
  try {
    const cfg = await invoke('delete_profile', { id: activeProfileId });
    syncProfilesFromConfig(cfg, { keepLocalEdits: true });
    applyConfigToForm(cfg);
    updateKeyHint();
    say(`已删除「${name}」`, 'ok');
  } catch (err) {
    say(String(err), 'err');
  }
};

document.querySelectorAll('.preset').forEach((b) => {
  b.onclick = () => {
    const preset = PROFILE_PRESETS[b.dataset.preset];
    if (!preset) return;
    el.form.elements.base_url.value = preset.base_url;
    el.form.elements.model.value = preset.model;
    updateKeyHint();
    say(`已填入 ${preset.name} 的接口与模型，保存后生效`);
  };
});

async function openSettings() {
  const cfg = await invoke('get_config');
  syncProfilesFromConfig(cfg);
  applyConfigToForm(cfg);
  updateKeyHint();
  el.msg.textContent = '';
  el.msg.className = 'msg';
  showView('settings');
  el.settings.scrollTop = 0;
  el.form.elements.base_url.focus({ preventScroll: true });
  refreshPermission();
  invoke('get_diagnostics').then(renderDiag).catch(() => {});
}

function renderDiag(d) {
  const stats = [`Glance v${d.version}`];
  if (d.schema_version != null) stats.push(`数据模式 v${d.schema_version}`);
  stats.push(`识别 ${d.last_ocr_ms != null ? d.last_ocr_ms + ' ms' : '—'}`);
  stats.push(`翻译 ${d.last_translate_ms != null ? d.last_translate_ms + ' ms' : '—'}`);
  stats.push(`累计翻译 ${d.total_translations} 次`);
  $('#diag-stats').textContent = stats.join(' · ');
  const err = $('#diag-error');
  err.hidden = !d.last_error;
  err.textContent = d.last_error ? `最近错误：${d.last_error}` : '';
}

$('#btn-open-logs').onclick = async () => {
  try { await invoke('open_log_dir'); say('已在 Finder 中打开日志目录', 'ok'); }
  catch (err) { say(String(err), 'err'); }
};
$('#btn-copy-diag').onclick = async () => {
  try { await invoke('copy_diagnostics'); say('诊断信息已复制，可以直接粘贴', 'ok'); }
  catch (err) { say(String(err), 'err'); }
};

function readForm() {
  const f = el.form.elements;
  captureFormIntoProfile();
  return {
    base_url: f.base_url.value.trim(),
    api_key: f.api_key.value.trim(),
    model: f.model.value.trim(),
    target_lang: normalizeTargetLang(f.target_lang.value),
    ocr_languages: [isValidOcrLanguage(f.ocr_languages.value) ? f.ocr_languages.value : 'auto'],
    temperature: parseTemperature(f.temperature.value),
    translation_style: normalizeTranslationStyle(f.translation_style.value),
    custom_prompt: sanitizeCustomPrompt(f.custom_prompt.value),
    profiles: profiles.map((p) => ({ ...p })),
    active_profile_id: activeProfileId,
    hotkey_capture: f.hotkey_capture.value.trim(),
    hotkey_clipboard: f.hotkey_clipboard.value.trim(),
    hotkey_lens: f.hotkey_lens.value.trim(),
    dictionary_mode: f.dictionary_mode.checked,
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

function say(text, cls = '') { el.msg.textContent = text; el.msg.className = 'msg ' + cls; }

el.form.onsubmit = async (e) => {
  e.preventDefault();
  if (await persistConfig()) {
    say('已保存', 'ok');
    setTimeout(() => showView('main'), 500);
  }
};

$('#btn-test').onclick = async () => {
  say('正在测试…');
  try { say(await invoke('test_connection', { config: readForm() }), 'ok'); }
  catch (err) { say(String(err), 'err'); }
};
$('#btn-cancel').onclick = () => showView('main');
$('#toggle-key').onclick = (e) => {
  const i = el.form.elements.api_key;
  i.type = i.type === 'password' ? 'text' : 'password';
  e.target.textContent = i.type === 'password' ? '显示' : '隐藏';
};

el.form.elements.base_url.oninput = updateKeyHint;

invoke('get_config').then((c) => {
  model = c.model;
  syncProfilesFromConfig(c);
  profileName = (c.profiles || []).find((p) => p.id === c.active_profile_id)?.name || '';
  // 首次运行：没配 Key 且不是本机端点 → 空态亮出两步引导卡
  needsSetup = !c.api_key && !isLocalEndpoint(c.base_url);
  captureHotkey = c.hotkey_capture || captureHotkey;
  renderOnbHotkey();
  renderEmpty();
});
refreshPermission();
refreshKnown();
invoke('review_count').then(setDue);
// 窗口重获焦点（如从系统设置切回来）→ 刷新权限状态、遇见本与待复习数
window.addEventListener('focus', () => { refreshPermission(); refreshKnown(); invoke('review_count').then(setDue); });
