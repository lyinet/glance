const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const { msg, followLanguage, errorText } = window.GlanceI18n;
const $ = (s) => document.querySelector(s);
const { wordTokens, isKnownWord, clamp, LENS_FONT_SIZE, normalizeLensFontSize, normalizeLensOpacity, nextLensOpacity } = window.GlanceHelpers;
const tr = $('#tr'), src = $('#src'), live = $('#live'), liveText = $('#live-text'), hitsEl = $('#hits');

let current = 0, paused = false, known = new Set();
let sourceApp = '', hint = null;

// The HTML fallback is only for startup. Give the live region one writer so
// a locale change cannot announce the idle state before the actual status.
liveText.removeAttribute('data-i18n');
function renderLensLabels() {
  const status = paused ? msg('paused')
    : sourceApp ? msg('listeningApp', { app: sourceApp }) : msg('listening');
  if (liveText.textContent !== status) liveText.textContent = status;
  // Do not overwrite translated subtitles when the interface language changes.
  if (hint) {
    const text = hint.kind === 'listening' ? msg('waiting')
      : hint.kind === 'startFailed' ? msg('lensStartFailed')
      : (hint.kind === 'error' ? '⚠︎ ' : '') + errorText(hint.message);
    if (tr.textContent !== text) tr.textContent = text;
  }
}
followLanguage(renderLensLabels);
// The startup cache is optional. Only confirmed preferences belong in it.
const lensCache = {};
try {
  for (const key of ['lens-size', 'lens-src', 'lens-op']) lensCache[key] = localStorage.getItem(key);
} catch {}
function cachePreference(key, value) {
  // Startup values are strings. Remember confirmed numbers so a font change
  // doesn't have to format the unchanged opacity again. Retry failed writes.
  const cached = lensCache[key];
  if (cached === value) return;
  const text = `${value}`;
  try {
    if (cached !== text) localStorage.setItem(key, text);
    lensCache[key] = value;
  } catch {}
}

const rootStyle = document.documentElement.style;
// Normalized integer sizes bound this per-window cache to 23 strings (14–36 px).
const fontPixels = [];
const shown = {};
const preview = {
  font_size(value) {
    shown.font_size = value;
    rootStyle.setProperty('--size', fontPixels[value] ??= value + 'px');
  },
  show_src(value) {
    shown.show_src = value;
    src.classList.toggle('hidden', !value);
    $('#b-src').classList.toggle('off', !value);
  },
  opacity(value) {
    shown.opacity = value;
    rootStyle.setProperty('--op', String(value));
    $('#b-op').textContent = Math.round(value * 100) + '%';
  },
};
function applyPrefs({ font_size, show_src, opacity }) {
  if (shown.font_size !== font_size) preview.font_size(font_size);
  if (shown.show_src !== show_src) preview.show_src(show_src);
  if (shown.opacity !== opacity) preview.opacity(opacity);
}
applyPrefs({
  font_size: normalizeLensFontSize(lensCache['lens-size']),
  show_src: lensCache['lens-src'] !== '0',
  opacity: normalizeLensOpacity(lensCache['lens-op']),
});

// Keep edits made during startup or an in-flight write, but discard edits
// from before an explicit import. The Rust command checks the same snapshot.
const saveDelay = 350;
let savedPrefs = null, edits = null, saveT = 0, saveAfter = 0, writing = false;
function sameAppearance(a, b) {
  return a.font_size === b.font_size && a.show_src === b.show_src && a.opacity === b.opacity;
}

function discardEdits() {
  if (saveT) clearTimeout(saveT);
  saveT = 0;
  saveAfter = 0;
  edits = null;
}

function acceptPrefs(p, submitted) {
  // Keep the exact server snapshot for the next conditional save.
  savedPrefs = p;
  // A matching acknowledgement is already on screen, along with any newer edits.
  let { font_size: font, show_src: source, opacity: level } = p;
  if (!submitted || !sameAppearance(p, submitted)) {
    font = normalizeLensFontSize(font);
    source = source !== false;
    level = normalizeLensOpacity(level);
    applyPrefs({ font_size: font, show_src: source, opacity: level, ...edits });
  }
  cachePreference('lens-size', font);
  cachePreference('lens-src', source ? '1' : '0');
  cachePreference('lens-op', level);
}

// An import may have superseded the reply. Compare with the current snapshot
// and keep the original debounce deadline for any remaining changes.
function resumeEdits() {
  if (sameAppearance(shown, savedPrefs)) discardEdits();
  else if (!saveT) savePrefs();
}

async function savePrefs() {
  saveT = 0;
  if (!savedPrefs || writing || !edits) return;
  const expected = savedPrefs;
  const prefs = { ...expected, ...edits };
  edits = null;
  if (sameAppearance(prefs, expected)) return;
  writing = true;
  try {
    const actual = await invoke('lens_save_prefs', { expected, prefs });
    if (savedPrefs === expected) acceptPrefs(actual, prefs);
  } catch {
    if (savedPrefs === expected) acceptPrefs(expected);
  } finally {
    writing = false;
    if (edits) resumeEdits();
  }
}

// A burst moves the deadline without cancelling a timer on every click.
// Only the first wake-up after another edit needs to check the clock.
const onSaveTimer = () => {
  if (saveAfter) {
    const remaining = Math.ceil(saveAfter - performance.now());
    saveAfter = 0;
    if (remaining > 0) {
      saveT = setTimeout(onSaveTimer, remaining);
      return;
    }
  }
  return savePrefs();
};

const editPref = (field, value) => {
  preview[field](value);
  // Until startup or an in-flight save settles, even a reversal is an edit.
  if (!writing && savedPrefs && sameAppearance(shown, savedPrefs)) {
    discardEdits();
    return;
  }
  if (!edits) edits = {};
  edits[field] = value;
  if (saveT) saveAfter = performance.now() + saveDelay;
  else saveT = setTimeout(onSaveTimer, saveDelay);
};

async function followPrefs() {
  await listen('lens-prefs', ({ payload }) => {
    discardEdits();
    acceptPrefs(payload);
  }).catch(() => {});
  const initial = await invoke('lens_get_prefs');
  if (initial && !savedPrefs) {
    acceptPrefs(initial);
    if (edits) resumeEdits();
  }
}
followPrefs().catch(() => {});

invoke('lexicon_words').then((w) => (known = new Set(w)));

// 与后端一致的简易词形还原（实现在 lib/helpers.js）
const isKnown = (w) => isKnownWord(w, known);

function renderSource(text) {
  src.textContent = '';
  for (const t of wordTokens(text)) {
    if (!t.word) { src.append(t.text); continue; }
    const s = document.createElement('span');
    s.className = 'w' + (isKnown(t.text) ? ' known' : '');
    s.textContent = t.text;
    s.onclick = (e) => { e.stopPropagation(); invoke('lens_lookup', { word: t.text, context: text }); };
    src.append(s);
  }
}

let pending = '', raf = 0;
const flush = () => { raf = 0; if (pending) { tr.append(pending); pending = ''; } };

listen('lens', ({ payload: e }) => {
  switch (e.kind) {
    case 'listening':
      if (e.id < current) return;
      current = e.id ?? current;
      pending = '';
      src.textContent = '';
      hitsEl.textContent = '';
      sourceApp = e.app || '';
      hint = e;
      tr.className = 'tr hint';
      renderLensLabels();
      break;
    case 'source':
      if (e.id <= current) return;
      pending = '';
      // Only a previous translation may stay visible until the next delta.
      if (hint) tr.textContent = '';
      hint = null;
      current = e.id;
      renderSource(e.text);
      tr.classList.add('stale');
      tr.classList.remove('hint');
      break;
    case 'delta':
      if (e.id !== current || hint) return;
      if (tr.classList.contains('stale')) { tr.textContent = ''; tr.className = 'tr'; }
      pending += e.text;
      if (!raf) raf = requestAnimationFrame(flush);
      break;
    case 'done':
      if (e.id === current && !hint) { flush(); tr.classList.remove('stale'); }
      break;
    case 'hits':
      if (e.id !== current) return;
      hitsEl.textContent = '';
      e.hits.slice(0, 3).forEach((h) => {
        const c = document.createElement('span');
        c.className = 'hit';
        const wb = document.createElement('b'); wb.textContent = h.word;
        const wn = document.createElement('span'); wn.className = 'n'; wn.textContent = h.encounters;
        c.append(wb, wn);
        c.title = h.gloss;
        hitsEl.append(c);
      });
      clearTimeout(window.__hitT);
      window.__hitT = setTimeout(() => (hitsEl.textContent = ''), 6000);
      break;
    case 'hint':
    case 'error':
      if (e.kind === 'error' && e.id !== current) return;
      pending = '';
      hint = e;
      tr.className = 'tr hint';
      renderLensLabels();
      break;
  }
}).then(() => invoke('lens_ready', { session: window.__GLANCE_LENS_SESSION__ }))
  .catch(() => {
    hint = { kind: 'startFailed' };
    tr.className = 'tr hint';
    renderLensLabels();
  });

$('#b-close').onclick = () => invoke('lens_stop');
$('#b-resel').onclick = () => invoke('lens_reselect');
const pauseButton = $('#b-pause');
pauseButton.onclick = () => {
  paused = !paused;
  invoke('lens_pause', { paused });
  pauseButton.textContent = paused ? '▶' : '❚❚';
  const title = paused ? 'resume' : 'pause';
  const label = paused ? 'resumeLens' : 'pauseLens';
  pauseButton.setAttribute('data-i18n-title', title);
  pauseButton.setAttribute('data-i18n-aria-label', label);
  pauseButton.title = msg(title);
  pauseButton.setAttribute('aria-label', msg(label));
  live.classList.toggle('paused', paused);
  renderLensLabels();
};
$('#b-src').onclick = () => editPref('show_src', !shown.show_src);
$('#b-op').onclick = () => editPref('opacity', nextLensOpacity(shown.opacity));
const { min: minSize, max: maxSize } = LENS_FONT_SIZE;
const setSize = next => {
  // Imports can start one pixel away from the limit.
  if (next > maxSize) next = maxSize;
  else if (next < minSize) next = minSize;
  if (next !== shown.font_size) editPref('font_size', next);
};
$('#b-bigger').onclick = () => setSize(shown.font_size + 2);
$('#b-smaller').onclick = () => setSize(shown.font_size - 2);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') invoke('lens_stop'); });
