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
} = window.GlanceHelpers;

const el = {
  empty: $('#empty'), result: $('#result'), skeleton: $('#skeleton'),
  tr: $('#translation'), err: $('#error'), src: $('#source'), srcView: $('#source-view'), srcApp: $('#src-app'),
  chip: $('#chip'), status: $('#status'), copy: $('#btn-copy'), explain: $('#btn-explain'), pin: $('#btn-pin'),
  mode: $('#btn-mode'), edit: $('#btn-edit'), retr: $('#btn-retranslate'), back: $('#btn-back'),
  hits: $('#hits'), collected: $('#collected'),
  main: $('#view-main'), settings: $('#view-settings'), lexicon: $('#view-lexicon'),
  review: $('#view-review'), report: $('#view-report'),
  form: $('#settings-form'), msg: $('#settings-msg'),
  lexList: $('#lex-list'), lexStats: $('#lex-stats'), lexEmpty: $('#lex-empty'), lexSearch: $('#lex-search'),
  lexBar: $('#lex-bar'), lexData: $('#lex-data'), lexTag: $('#lex-tag'), lexSort: $('#lex-sort'),
  restoreBar: $('#restore-bar'), restoreFile: $('#restore-file'),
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

const MODE_LABEL = { translate: '翻译', dict: '词典', explain: '讲讲' };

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
    c.innerHTML = `<b></b><small></small><span class="n">${h.encounters}</span>`;
    c.querySelector('b').textContent = h.word;
    c.querySelector('small').textContent = h.gloss;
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
      showView('main');
      resetResult();
      el.skeleton.hidden = false;
      setSource('', '');
      el.status.textContent = '正在识别…';
      break;
    case 'source':
      current = e.id;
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
      el.collected.innerHTML = e.isNew ? '已收进遇见本' : `第 <b>${escapeHtml(e.encounters)}</b> 次遇见`;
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

// ---------- 按钮 ----------
$('#btn-capture').onclick = () => invoke('capture_now');
$('#btn-close').onclick = () => invoke('hide_window');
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
document.addEventListener('keydown', (e) => {
  if (!el.review.hidden && !e.metaKey && !e.ctrlKey) {
    if (e.key === ' ' && !rvRevealed) { e.preventDefault(); reveal(); return; }
    if (rvRevealed && (e.key === '1' || e.key === 'ArrowLeft')) { e.preventDefault(); grade(false); return; }
    if (rvRevealed && (e.key === '2' || e.key === 'ArrowRight' || e.key === ' ')) { e.preventDefault(); grade(true); return; }
  }
  const meta = e.metaKey || e.ctrlKey;
  const k = e.key.toLowerCase();
  const inField = ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName);
  if (e.key === 'Escape') {
    e.preventDefault();
    if (!el.src.hidden) toggleEdit(false);
    else if (!el.review.hidden || !el.report.hidden) openLexicon();
    else if (el.main.hidden) showView('main'); else invoke('hide_window');
  } else if (meta && e.key === 'Enter' && document.activeElement === el.src) {
    e.preventDefault(); toggleEdit(false); retranslate();
  } else if (meta && k === 'r') { e.preventDefault(); invoke('capture_now'); }
  else if (meta && k === 'p') { e.preventDefault(); togglePin(); }
  else if (meta && k === 'b') { e.preventDefault(); el.lexicon.hidden ? openLexicon() : showView('main'); }
  else if (meta && k === 'e') { e.preventDefault(); if (!el.explain.disabled) el.explain.click(); }
  else if (meta && e.key === ',') { e.preventDefault(); openSettings(); }
  else if (meta && k === 'c') {
    // 没有选中文字时，⌘C 直接复制整段译文
    const sel = window.getSelection()?.toString();
    if (!sel && !inField && !el.copy.disabled) { e.preventDefault(); copyText(el.tr.textContent.trim(), el.copy); }
  } else if (meta && k === 'f' && !el.lexicon.hidden) { e.preventDefault(); el.lexSearch.focus(); }
});

// ---------- 视图 ----------
function showView(v) {
  for (const k of ['main', 'settings', 'lexicon', 'review', 'report']) el[k].hidden = v !== k;
  $('#btn-book').classList.toggle('on', v === 'lexicon');
}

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
document.querySelectorAll('.seg button').forEach((b) => (b.onclick = async () => {
  lexTab = b.dataset.tab;
  document.querySelectorAll('.seg button').forEach((x) => x.classList.toggle('on', x === b));
  if (lexTab === 'history') histEntries = await invoke('history_list');
  renderLexicon();
}));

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

function renderHistory() {
  const q = el.lexSearch.value.trim().toLowerCase();
  const list = q ? histEntries.filter((h) => h.source.toLowerCase().includes(q) || h.result.includes(q)) : histEntries;
  el.lexStats.textContent = histEntries.length ? `最近 ${histEntries.length} 条 · 只保存在本机` : '';
  el.lexEmpty.hidden = true;
  el.lexList.textContent = '';
  if (!histEntries.length) { el.lexStats.textContent = '还没有翻译记录'; return; }
  for (const h of list) {
    const item = document.createElement('div');
    item.className = 'lex-item hist-item';
    item.innerHTML = '<div class="src"></div><div class="res"></div><div class="meta"></div>';
    item.querySelector('.src').textContent = h.source;
    item.querySelector('.res').textContent = h.result;
    item.querySelector('.meta').textContent = joinStatus(MODE_LABEL[h.mode] || h.mode, h.app, ago(h.ts));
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
    return renderHistory();
  }
  el.lexBar.hidden = false;
  el.lexData.hidden = false;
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
  el.lexStats.innerHTML = total
    ? `<b>${total}</b> 个词 · 本周遇见 <b>${week}</b> 个 · <b>${friends}</b> 个老朋友（遇见 ≥3 次）` +
      (starred ? ` · <b>${starred}</b> 星标` : '') + (archived ? ` · <b>${archived}</b> 已归档` : '')
    : '';
  el.lexEmpty.hidden = total > 0;
  el.lexList.textContent = '';
  for (const e of list) {
    const item = document.createElement('div');
    item.className = 'lex-item' + (e.archived ? ' archived' : '');
    item.dataset.word = e.word;
    item.innerHTML = `<div class="row1"><span class="star"></span><span class="word"></span><span class="gloss"></span><span class="count"></span></div>
      <div class="tagrow"></div><div class="ctx"></div><div class="def"></div><div class="sightings"></div>
      <div class="edit">
        <label>释义<input class="e-gloss" maxlength="60" spellcheck="false" /></label>
        <label>笔记<textarea class="e-note" rows="2" maxlength="500" placeholder="你的助记、联想……"></textarea></label>
        <label>标签<input class="e-tags" placeholder="逗号分隔，最多 10 个" spellcheck="false" /></label>
        <div class="edit-actions">
          <button class="e-star ghost">星标</button>
          <button class="e-arch ghost">归档</button>
          <button class="e-del ghost">删除</button>
          <span class="spacer"></span>
          <button class="e-save ghost primary">保存</button>
        </div>
      </div>
      <button class="del" title="移出遇见本">✕</button>`;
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
  banner.hidden = !n; banner.innerHTML = `<b>${n}</b> 个词在等你回响 · 约 ${Math.max(1, Math.round(n * 0.15))} 分钟`;
  $('#lex-review').textContent = n ? `回响 ${n}` : '回响';
}
$('#due-banner').onclick = () => openReview();
$('#lex-review').onclick = () => openReview();

let rvQueue = [], rvIndex = 0, rvRevealed = false, rvStats = { ok: 0, miss: 0 }, rvCur = null;
async function openReview() {
  rvQueue = await invoke('lexicon_due');
  rvIndex = 0; rvStats = { ok: 0, miss: 0 };
  showView('review');
  nextCard();
}
function nextCard() {
  const done = $('#rv-done');
  rvRevealed = false;
  if (rvIndex >= rvQueue.length) {
    $('#rv-card').hidden = true; document.querySelector('.review .rv-actions').hidden = true;
    done.hidden = false;
    const n = rvStats.ok + rvStats.miss;
    done.innerHTML = n
      ? `<p class="big">${rvStats.ok}<small> / ${n}</small></p><p>这一轮回响完成</p><p class="sub">记得 ${rvStats.ok} 个 · 再练 ${rvStats.miss} 个<br/>忘掉的词 10 分钟后会再回来。在屏幕上真实遇见它们，也算一次复习。</p>`
      : `<p class="big">0</p><p>现在没有要回响的词</p><p class="sub">新词会在 1 天、2 天、4 天、7 天……后回来找你。<br/>如果你先在屏幕上遇见它，Glance 会自动帮你记一次复习。</p>`;
    $('#rv-progress').textContent = ''; $('#rv-dots').textContent = '';
    return;
  }
  done.hidden = true; $('#rv-card').hidden = false; document.querySelector('.review .rv-actions').hidden = false;
  rvCur = rvQueue[rvIndex];
  $('#rv-progress').textContent = `${rvIndex + 1} / ${rvQueue.length}`;
  const dots = $('#rv-dots'); dots.textContent = '';
  const nd = Math.min(rvQueue.length, 12), cur = Math.floor(rvIndex * nd / rvQueue.length);
  for (let i = 0; i < nd; i++) { const d = document.createElement('i'); if (i <= cur) d.className = 'on'; dots.append(d); }
  const prompt = $('#rv-prompt'); prompt.textContent = '';
  // 优先用你遇见它的那句话（挖空），没有句子就看词想意思
  const sightings = rvCur.sightings.filter((s) => clozeOf(s.sentence, rvCur.word));
  const s = sightings.length ? sightings[Math.floor(Math.random() * sightings.length)] : null;
  const parts = s && clozeOf(s.sentence, rvCur.word);
  if (parts) {
    const blank = document.createElement('span'); blank.className = 'blank'; blank.textContent = parts[1];
    prompt.append(parts[0], blank, parts[2]);
    const hint = document.createElement('span'); hint.className = 'hint'; hint.textContent = `提示：${rvCur.gloss || '想想这里是哪个词'}`;
    prompt.append(hint);
    $('#rv-where').textContent = `你${ago(s.ts)}在 ${s.app || '屏幕上'} 遇见过这句话 · 共遇见 ${rvCur.encounters} 次`;
  } else {
    prompt.innerHTML = '<b></b><span class="hint">它是什么意思？</span>';
    prompt.querySelector('b').textContent = rvCur.word;
    $('#rv-where').textContent = `${ago(rvCur.added)}查过 · 共遇见 ${rvCur.encounters} 次`;
  }
  $('#rv-answer').hidden = true;
  $('#rv-show').hidden = false; $('#rv-forgot').hidden = true; $('#rv-remember').hidden = true;
}
function reveal() {
  if (!rvCur) return;
  rvRevealed = true;
  document.querySelector('#rv-prompt .blank')?.classList.add('filled');
  $('#rv-word').textContent = rvCur.word;
  $('#rv-gloss').textContent = rvCur.gloss;
  $('#rv-def').textContent = rvCur.definition.split('\n').slice(1).join('\n').trim();
  $('#rv-answer').hidden = false;
  $('#rv-show').hidden = true; $('#rv-forgot').hidden = false; $('#rv-remember').hidden = false;
}
async function grade(ok) {
  if (!rvCur || !rvRevealed) return;
  rvRevealed = false;
  ok ? rvStats.ok++ : rvStats.miss++;
  await invoke('lexicon_review', { word: rvCur.word, remembered: ok });
  rvIndex++;
  nextCard();
}
$('#rv-show').onclick = reveal;
$('#rv-forgot').onclick = () => grade(false);
$('#rv-remember').onclick = () => grade(true);
$('#rv-quit').onclick = () => openLexicon();

// ---------- 遇见周报：一张可以晒的图 ----------
let reportData = '';
const today = todayStr;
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
function buildReport(entries) {
  const W = 1080, H = 1440, c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d');
  const weekAgo = Date.now() / 1000 - 7 * 86400;
  const week = entries.filter((e) => e.last_seen >= weekAgo);
  const meetings = week.reduce((n, e) => n + e.sightings.filter((s) => s.ts >= weekAgo).length + (e.added >= weekAgo ? 1 : 0), 0);
  const fresh = week.filter((e) => e.added >= weekAgo).length;
  const apps = {}; week.forEach((e) => e.sightings.filter((s) => s.ts >= weekAgo && s.app).forEach((s) => (apps[s.app] = (apps[s.app] || 0) + 1)));
  const topApps = Object.entries(apps).sort((a, b) => b[1] - a[1]).slice(0, 3).map((a) => a[0]);
  const top = week.slice().sort((a, b) => b.encounters - a.encounters).slice(0, 5);
  const mastered = entries.filter((e) => e.stage >= 8).length;
  const font = (w, s) => `${w} ${s}px -apple-system, "PingFang SC", sans-serif`;

  const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#1A1244'); g.addColorStop(.55, '#3A1550'); g.addColorStop(1, '#5A1E3C');
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  const glow = (cx, cy, r, col) => { const rg = x.createRadialGradient(cx, cy, 0, cx, cy, r); rg.addColorStop(0, col); rg.addColorStop(1, 'transparent'); x.fillStyle = rg; x.fillRect(0, 0, W, H); };
  glow(920, 140, 560, 'rgba(242,84,45,.38)'); glow(100, 1320, 620, 'rgba(120,90,255,.34)');

  x.fillStyle = 'rgba(255,255,255,.6)'; x.font = font(500, 30); x.fillText(`遇见周报 · ${today()}`, 90, 140);
  x.fillStyle = '#fff'; x.font = font(700, 76); x.fillText(`这周我在屏幕上`, 90, 260);
  const big = `遇见了 ${week.length} 个英文词`;
  const tg = x.createLinearGradient(90, 0, 990, 0); tg.addColorStop(0, '#FFB199'); tg.addColorStop(1, '#FF6A3D');
  x.fillStyle = tg; x.fillText(big, 90, 360);
  x.fillStyle = 'rgba(255,255,255,.65)'; x.font = font(400, 32);
  x.fillText(`重逢 ${meetings} 次 · 新认识 ${fresh} 个 · 已掌握 ${mastered} 个`, 90, 430);
  if (topApps.length) x.fillText(`大多在 ${topApps.join('、')} 里`, 90, 480);

  let y = 580;
  x.font = font(600, 30); x.fillStyle = 'rgba(255,255,255,.5)'; x.fillText('本周最常遇见', 90, y); y += 40;
  for (const e of top) {
    x.fillStyle = 'rgba(255,255,255,.07)'; x.beginPath(); x.roundRect(70, y, 940, 140, 28); x.fill();
    x.fillStyle = '#fff'; x.font = font(700, 46); x.fillText(e.word, 110, y + 64);
    const ww = x.measureText(e.word).width;
    x.font = font(400, 30); x.fillStyle = 'rgba(255,255,255,.7)'; x.fillText(e.gloss.slice(0, 16), 130 + ww, y + 62);
    const tag = `×${e.encounters}`; x.font = font(700, 34); x.fillStyle = '#FF8A6B'; x.fillText(tag, 1010 - 40 - x.measureText(tag).width, y + 62);
    const s = e.sightings.at(-1);
    if (s) { x.font = font(400, 24); x.fillStyle = 'rgba(255,255,255,.45)'; wrapText(x, `“${s.sentence}”`, 110, y + 108, 860, 30, 1); }
    y += 160;
  }
  if (!top.length) { x.font = font(400, 34); x.fillStyle = 'rgba(255,255,255,.6)'; x.fillText('这周还没有遇见生词，去读点英文吧', 90, y + 60); }

  x.fillStyle = 'rgba(255,255,255,.85)'; x.font = font(700, 34); x.fillText('Glance 瞥译', 90, H - 110);
  x.fillStyle = 'rgba(255,255,255,.5)'; x.font = font(400, 26); x.fillText('看懂此刻，记住遇见 · 单词是在真实生活里重逢记住的', 90, H - 66);
  return c.toDataURL('image/png');
}
$('#lex-report').onclick = async () => {
  const entries = lexEntries.length ? lexEntries : await invoke('lexicon_list');
  reportData = buildReport(entries);
  $('#report-img').src = reportData;
  $('#report-msg').textContent = '';
  showView('report');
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
  el.form.elements.base_url.focus();
  invoke('get_diagnostics').then(renderDiag).catch(() => {});
}

function renderDiag(d) {
  const stats = [`Glance v${d.version}`];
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
    launch_at_login: f.launch_at_login.checked,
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
  profileName = (c.profiles || []).find((p) => p.id === c.active_profile_id)?.name || '';
});
refreshKnown();
invoke('review_count').then(setDue);
window.addEventListener('focus', () => { refreshKnown(); invoke('review_count').then(setDue); });
