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
  if (drag?.region) renderSize(drag.region);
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
    const previous = meta;
    meta = next
      ? await invoke('lens_selector_next_monitor', { revision: meta.revision })
      : await invoke('lens_selector_meta');
    if (closed) return;
    if (!meta) return cancel();
    renderHint();
    // A rejected capture can also move the overlay after a display change.
    if (next || (previous && (previous.width !== meta.width ||
      previous.height !== meta.height || previous.scale !== meta.scale))) {
      await new Promise(resolve => requestAnimationFrame(resolve));
    }
    busy = false;
  } catch {
    cancel();
  }
}
followLanguage(renderHint);
loadScreen();

window.addEventListener('pointerdown', e => {
  if (closed || busy || drag || e.button !== 0 || e.isPrimary === false) return;
  const view = { width: window.innerWidth, height: window.innerHeight };
  const select = window.GlanceSelection.begin(e, view, meta);
  if (!select) return;
  drag = { pointerId: e.pointerId, view, select };
  document.body.setPointerCapture?.(e.pointerId);
  document.body.classList.add('dragging');
  dim.style.display = 'none';
  draw(e);
});
window.addEventListener('pointermove', e => {
  const active = drag;
  if (!active || e.pointerId !== active.pointerId) return;
  if (!Number.isFinite(e.clientX) || !Number.isFinite(e.clientY)) return reset();
  if (!active.pending) {
    requestAnimationFrame(() => {
      // A pointer ID can be reused after Tab, cancellation or a quick retry.
      if (drag !== active) return;
      const last = active.pending;
      active.pending = null;
      draw(last);
    });
  }
  active.pending = e;
});
window.addEventListener('pointerup', async e => {
  if (!drag || e.pointerId !== drag.pointerId) return;
  // Always validate the release itself, even if its rounded box is unchanged.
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
    if (drag && (e.pointerId == null || e.pointerId === drag.pointerId)) reset();
  });
}

function draw(e) {
  const { select, view } = drag;
  if (view.width !== window.innerWidth || view.height !== window.innerHeight) return reset();
  const selected = select(e);
  if (!selected) return reset();
  const previous = drag.region;
  const { x, y, w, h } = selected.region;
  const resized = previous?.w !== w || previous?.h !== h;
  if (!resized && previous.x === x && previous.y === y) return selected;
  drag.region = selected.region;
  const { left, top, width, height } = selected.box;
  if (!previous) box.style.display = 'block';
  if (previous?.x !== x) box.style.left = left + 'px';
  if (previous?.y !== y) box.style.top = top + 'px';
  if (previous?.w !== w) box.style.width = width + 'px';
  if (previous?.h !== h) box.style.height = height + 'px';
  if (resized) renderSize(selected.region);
  // Avoid forcing layout on every pointer event just to read the label width.
  const inside = top < 24, alignLeft = left + width < 220;
  if (drag.inside !== inside) {
    size.style.top = inside ? '2px' : '-24px';
    drag.inside = inside;
  }
  if (drag.alignLeft !== alignLeft) {
    size.style.left = alignLeft ? '0' : 'auto';
    size.style.right = alignLeft ? 'auto' : '0';
    drag.alignLeft = alignLeft;
  }
  return selected;
}

function renderSize({ w, h }) {
  const scale = meta.scale;
  size.textContent = msg('selectionSize', {
    w, h, pw: Math.round(w * scale), ph: Math.round(h * scale),
  });
}
window.focus();
