const { invoke } = window.__TAURI__.core;
const box = document.getElementById('box'), size = document.getElementById('size'), dim = document.getElementById('dim');
const hintSub = document.getElementById('hint-sub'), hintTitle = document.getElementById('hint-title');
const { msg, followLanguage } = window.GlanceI18n;
let meta, drag, busy = false, closed = false;

function renderHint() {
  hintTitle.textContent = msg(meta?.reselect ? 'selectAgain' : 'selectArea');
  const keys = [msg('drag') + ' '];
  const key = (name) => {
    const kbd = document.createElement('kbd');
    kbd.textContent = name;
    return kbd;
  };
  if (meta?.monitor_count > 1) keys.push(key('Tab'), ' ' + msg('switchMonitor') + ' ');
  keys.push(key('Esc'), ' ' + msg('cancel'));
  hintSub.replaceChildren(...keys);
  if (drag?.last) draw(drag.last);
}

function reset() {
  drag = null;
  box.style.display = 'none';
  document.body.classList.remove('dragging');
  dim.style.display = '';
}

function cancel() {
  if (closed) return;
  closed = true;
  reset();
  invoke('lens_select_cancel').catch(() => {});
}

async function loadScreen(next = false) {
  busy = true;
  reset();
  try {
    meta = next
      ? await invoke('lens_selector_next_monitor', { revision: meta.revision })
      : await invoke('lens_selector_meta');
    if (closed) return;
    if (!meta) return cancel();
    renderHint();
    // Allow the WebView to apply the new viewport before accepting another drag.
    if (next) await new Promise(resolve => requestAnimationFrame(resolve));
    busy = false;
  } catch {
    cancel();
  }
}
followLanguage(renderHint);
loadScreen();

window.addEventListener('pointerdown', e => {
  if (closed || busy || drag || e.button !== 0 || e.isPrimary === false) return;
  drag = { start: e, view: { width: window.innerWidth, height: window.innerHeight } };
  document.body.setPointerCapture?.(e.pointerId);
  document.body.classList.add('dragging');
  dim.style.display = 'none';
  draw(e);
});
window.addEventListener('pointermove', e => {
  if (drag && e.pointerId === drag.start.pointerId) draw(e);
});
window.addEventListener('pointerup', async e => {
  if (!drag || e.pointerId !== drag.start.pointerId) return;
  const selected = draw(e);
  if (e.button !== 0 || !selected?.valid) return reset();
  drag = null;
  busy = true;
  try {
    const ok = await invoke('lens_region_selected', { revision: meta.revision, ...selected.region });
    if (!ok && !closed) loadScreen();
  } catch {
    cancel();
  }
});
window.addEventListener('keydown', e => {
  if (e.key === 'Escape') cancel();
  if (e.key !== 'Tab') return;
  e.preventDefault();
  if (!closed && !busy && !e.repeat && meta.monitor_count > 1) loadScreen(true);
});
for (const name of ['pointercancel', 'lostpointercapture', 'blur', 'resize']) {
  window.addEventListener(name, e => {
    if (drag && (e.pointerId == null || e.pointerId === drag.start.pointerId)) reset();
  });
}

function draw(e) {
  const { start, view } = drag;
  if (view.width !== window.innerWidth || view.height !== window.innerHeight) return reset();
  const selected = window.GlanceSelection(start, e, view, meta);
  if (!selected) return reset();
  drag.last = e;
  const { left, top, width, height } = selected.box;
  Object.assign(box.style, {
    display: 'block', left: left + 'px', top: top + 'px', width: width + 'px', height: height + 'px',
  });
  const { w, h } = selected.region;
  const scale = meta.scale;
  size.textContent = msg('selectionSize', {
    w, h, pw: Math.round(w * scale), ph: Math.round(h * scale),
  });
  size.style.top = top < 24 ? '2px' : '-24px';
  // Avoid forcing layout on every pointer event just to read the label width.
  size.style.left = left + width < 220 ? '0' : 'auto';
  size.style.right = left + width < 220 ? 'auto' : '0';
  return selected;
}
window.focus();
