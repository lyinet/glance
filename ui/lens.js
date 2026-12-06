const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const $ = (s) => document.querySelector(s);
const { wordTokens, isKnownWord, clamp, parseNumber } = window.GlanceHelpers;
const tr = $('#tr'), src = $('#src'), live = $('#live'), liveText = $('#live-text'), hitsEl = $('#hits');

let current = 0, paused = false, showSrc = true, known = new Set();
let size = clamp(parseNumber(localStorage.getItem('lens-size'), 22), 13, 40);
document.documentElement.style.setProperty('--size', size + 'px');
if (localStorage.getItem('lens-src') === '0') { showSrc = false; src.classList.add('hidden'); $('#b-src').classList.add('off'); }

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
        c.innerHTML = '<b></b><span class="n"></span>'; c.querySelector('b').textContent = h.word; c.querySelector('.n').textContent = h.encounters;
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
$('#b-pause').onclick = () => {
  paused = !paused;
  invoke('lens_pause', { paused });
  $('#b-pause').textContent = paused ? '▶' : '❚❚';
  live.classList.toggle('paused', paused);
  liveText.textContent = paused ? '已暂停' : '正在听字幕';
};
$('#b-src').onclick = () => {
  showSrc = !showSrc;
  src.classList.toggle('hidden', !showSrc);
  $('#b-src').classList.toggle('off', !showSrc);
  localStorage.setItem('lens-src', showSrc ? '1' : '0');
};
const setSize = (d) => {
  size = clamp(size + d, 13, 40);
  document.documentElement.style.setProperty('--size', size + 'px');
  localStorage.setItem('lens-size', String(size));
};
$('#b-bigger').onclick = () => setSize(2);
$('#b-smaller').onclick = () => setSize(-2);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') invoke('lens_stop'); });
