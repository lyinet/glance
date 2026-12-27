const { invoke } = window.__TAURI__.core;
const box = document.getElementById('box'), size = document.getElementById('size'), dim = document.getElementById('dim');
const hintSub = document.getElementById('hint-sub'), hintTitle = document.getElementById('hint-title');
let sx = 0, sy = 0, down = false;

const { msg, followLanguage } = window.GlanceI18n;
let meta = {};
function renderHint() {
  hintTitle.textContent = meta.reselect ? msg('selectAgain') : msg('selectArea');
  if (meta.monitor_count > 1) {
    const tab = document.createElement('kbd');
    tab.textContent = 'Tab';
    const esc = document.createElement('kbd');
    esc.textContent = 'Esc';
    hintSub.replaceChildren(msg('drag') + ' ', tab, ' ' + msg('switchMonitor') + ' ', esc, ' ' + msg('cancel'));
  }
}
followLanguage(renderHint);
invoke('lens_selector_meta').then((m) => {
  meta = m || {};
  renderHint();
}).catch(() => {});

window.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return; // 只认左键，右键/中键不触发框选
  down = true; sx = e.clientX; sy = e.clientY;
  document.body.classList.add('dragging'); dim.style.display = 'none';
  draw(e);
});
window.addEventListener('mousemove', (e) => down && draw(e));
window.addEventListener('mouseup', (e) => {
  if (!down) return;
  down = false;
  if (e.button !== 0) { reset(); return; }
  const r = rect(e);
  if (r.w < 24 || r.h < 12) { reset(); return; }
  invoke('lens_region_selected', r);
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { down = false; reset(); invoke('lens_select_cancel'); }
  else if (e.key === 'Tab') { e.preventDefault(); down = false; reset(); invoke('lens_selector_next_monitor'); }
});
window.addEventListener('blur', () => { down = false; reset(); });
function rect(e) {
  return { x: Math.min(sx, e.clientX), y: Math.min(sy, e.clientY), w: Math.abs(e.clientX - sx), h: Math.abs(e.clientY - sy) };
}
function draw(e) {
  const r = rect(e);
  Object.assign(box.style, { display: 'block', left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' });
  size.textContent = `${Math.round(r.w)} × ${Math.round(r.h)}`;
}
function reset() {
  box.style.display = 'none'; document.body.classList.remove('dragging'); dim.style.display = '';
}
window.focus();
