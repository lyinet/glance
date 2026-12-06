const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const $ = (s) => document.querySelector(s);
const { wordTokens, isKnownWord, clamp, parseNumber, normalizeLensFontSize, normalizeLensOpacity, nextLensOpacity } = window.GlanceHelpers;
const tr = $('#tr'), src = $('#src'), live = $('#live'), liveText = $('#live-text'), hitsEl = $('#hits');

let current = 0, paused = false, known = new Set();
// 持久化偏好：先吃 localStorage 避免启动闪动，再用后端 config 覆盖（跨窗体/重装也一致）
let size = normalizeLensFontSize(localStorage.getItem('lens-size'));
let showSrc = localStorage.getItem('lens-src') !== '0';
let opacity = normalizeLensOpacity(localStorage.getItem('lens-op'));
let intervalMs = 800;

function applyPrefs() {
  document.documentElement.style.setProperty('--size', size + 'px');
  document.documentElement.style.setProperty('--op', String(opacity));
  src.classList.toggle('hidden', !showSrc);
  $('#b-src').classList.toggle('off', !showSrc);
  $('#b-op').textContent = Math.round(opacity * 100) + '%';
}
applyPrefs();

let saveT = 0;
function persistPrefs() {
  localStorage.setItem('lens-size', String(size));
  localStorage.setItem('lens-src', showSrc ? '1' : '0');
  localStorage.setItem('lens-op', String(opacity));
  // 连续调整合并成一次写盘
  clearTimeout(saveT);
  saveT = setTimeout(() => invoke('lens_save_prefs', {
    prefs: { font_size: size, show_src: showSrc, interval_ms: intervalMs, opacity },
  }), 350);
}

invoke('lens_get_prefs').then((p) => {
  if (!p) return;
  size = normalizeLensFontSize(p.font_size);
  showSrc = p.show_src !== false;
  opacity = normalizeLensOpacity(p.opacity);
  intervalMs = clamp(parseNumber(p.interval_ms, 800), 300, 3000);
  applyPrefs();
  localStorage.setItem('lens-size', String(size));
  localStorage.setItem('lens-src', showSrc ? '1' : '0');
  localStorage.setItem('lens-op', String(opacity));
}).catch(() => {});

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
      liveText.textContent = e.app ? `正在听 ${e.app}` : '正在听字幕';
      tr.className = 'tr hint';
      tr.textContent = '字幕出现后会在这里翻译';
      break;
    case 'source':
      current = e.id;
      renderSource(e.text);
      tr.classList.add('stale');
      tr.classList.remove('hint');
      break;
    case 'delta':
      if (e.id !== current) return;
      if (tr.classList.contains('stale')) { tr.textContent = ''; tr.className = 'tr'; }
      pending += e.text;
      if (!raf) raf = requestAnimationFrame(flush);
      break;
    case 'done':
      if (e.id === current) { flush(); tr.classList.remove('stale'); }
      break;
    case 'hits':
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
      tr.className = 'tr hint';
      tr.textContent = e.message;
      break;
    case 'error':
      tr.className = 'tr hint';
      tr.textContent = '⚠︎ ' + e.message;
      break;
  }
});

$('#b-close').onclick = () => invoke('lens_stop');
$('#b-resel').onclick = () => invoke('lens_reselect');
$('#b-pause').onclick = () => {
  paused = !paused;
  invoke('lens_pause', { paused });
  $('#b-pause').textContent = paused ? '▶' : '❚❚';
  live.classList.toggle('paused', paused);
  liveText.textContent = paused ? '已暂停' : '正在听字幕';
};
$('#b-src').onclick = () => { showSrc = !showSrc; applyPrefs(); persistPrefs(); };
$('#b-op').onclick = () => { opacity = nextLensOpacity(opacity); applyPrefs(); persistPrefs(); };
const setSize = (d) => { size = clamp(size + d, 14, 36); applyPrefs(); persistPrefs(); };
$('#b-bigger').onclick = () => setSize(2);
$('#b-smaller').onclick = () => setSize(-2);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') invoke('lens_stop'); });
