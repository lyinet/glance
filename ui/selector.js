const { invoke } = window.__TAURI__.core;
const box = document.getElementById('box'), size = document.getElementById('size'), dim = document.getElementById('dim');
const hintSub = document.getElementById('hint-sub'), hintTitle = document.getElementById('hint-title');
const { msg, followLanguage } = window.GlanceI18n;
const { isFinite: finite } = Number;
const { round } = Math;
// The overlay keeps its Window across drags and monitor changes. Bind the
// browser method once, but leave every preview callback scoped to its drag.
const requestFrame = window.requestAnimationFrame.bind(window);
let meta, drag, busy = false, closed = false;
let hintLocale, multipleMonitors, formatSize;

// Only the literals depend on language. Leave the slots unfilled so a
// translation with a different field order can use the general formatter.
function sizeFormatter() {
  const template = msg('selectionSize', {});
  const parts = template.match(/^([^{}]*)\{w\}([^{}]*)\{h\}([^{}]*)\{pw\}([^{}]*)\{ph\}([^{}]*)$/);
  if (!parts) return (w, h, pw, ph) => msg('selectionSize', { w, h, pw, ph });
  const [, prefix, points, unit, pixels, suffix] = parts;
  return (w, h, pw, ph) => `${prefix}${w}${points}${h}${unit}${pw}${pixels}${ph}${suffix}`;
}

function renderHint() {
  const { locale } = window.GlanceI18n;
  const title = meta?.reselect ? 'selectAgain' : 'selectArea';
  // apply() handles language changes. Only a new selection mode changes the key.
  if (hintTitle.dataset.i18n !== title) {
    hintTitle.dataset.i18n = title;
    hintTitle.textContent = msg(title);
  }
  const multi = meta?.monitor_count > 1;
  if (hintLocale === locale && multipleMonitors === multi) return;
  if (hintLocale !== locale) formatSize = sizeFormatter();
  hintLocale = locale;
  multipleMonitors = multi;
  const keys = [msg('drag') + ' '];
  const key = (name) => {
    const kbd = document.createElement('kbd');
    kbd.textContent = name;
    return kbd;
  };
  if (multi) keys.push(key('Tab'), ' ' + msg('switchMonitor') + ' ');
  keys.push(key('Esc'), ' ' + msg('cancel'));
  hintSub.replaceChildren(...keys);
  if (drag?.region) drag.renderSize(drag.region);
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
      await new Promise(resolve => requestFrame(resolve));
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
  const latest = { clientX: e.clientX, clientY: e.clientY };
  // draw compares only the current and previous frames. The submitted
  // region is copied before this drag ends, so two reusable slots suffice.
  const select = window.GlanceSelection.begin(latest, view, meta, { reuseSlots: true });
  if (!select) return;
  // Keep only coordinates between frames. A new drag gets its own callback
  // even if the pointer ID is reused after Tab, cancellation or a quick retry.
  const active = {
    pointerId: e.pointerId, view, select, latest, pending: false,
    // Both CSSStyleDeclarations stay live for the whole drag.
    boxStyle: box.style, sizeStyle: size.style,
    renderSize: sizeRenderer(meta.scale),
    preview() {
      if (drag !== active) return;
      active.pending = false;
      draw(active, latest);
    },
  };
  drag = active;
  document.body.setPointerCapture?.(e.pointerId);
  document.body.classList.add('dragging');
  dim.style.display = 'none';
  draw(active, latest);
});

window.addEventListener('pointermove', e => {
  const active = drag;
  if (!active || e.pointerId !== active.pointerId) return;
  const { clientX, clientY } = e;
  if (!finite(clientX) || !finite(clientY)) return reset();
  // A queued frame must still receive a move back to the painted position.
  const pending = active.pending;
  if (!pending && active.select.samePreview(clientX, clientY)) return;
  active.latest.clientX = clientX;
  active.latest.clientY = clientY;
  if (!pending) {
    active.pending = true;
    requestFrame(active.preview);
  }
});
window.addEventListener('pointerup', async e => {
  if (!drag || e.pointerId !== drag.pointerId) return;
  // resize cancels previews. Recheck synchronously in case release arrives
  // before the resize event for a changed display.
  const { view } = drag;
  if (view.width !== window.innerWidth || view.height !== window.innerHeight) return reset();
  // Always validate the release itself, even if its rounded box is unchanged.
  const selected = draw(drag, e);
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

const draw = (active, e) => {
  const selected = active.select(e);
  if (!selected) return reset();
  const previous = active.region;
  // A queued move may return to the exact endpoint already on screen.
  if (previous === selected.region) return selected;
  const { x, y, w, h } = selected.region;
  const resizeW = previous?.w !== w, resizeH = previous?.h !== h;
  active.region = selected.region;
  const { left, top, width, height } = selected.box;
  const { boxStyle, sizeStyle } = active;
  if (!previous) boxStyle.display = 'block';
  if (previous?.x !== x) boxStyle.left = left + 'px';
  if (previous?.y !== y) boxStyle.top = top + 'px';
  if (resizeW) boxStyle.width = width + 'px';
  if (resizeH) boxStyle.height = height + 'px';
  if (resizeW || resizeH) active.renderSize(selected.region, previous);
  // Avoid forcing layout on every pointer event just to read the label width.
  const inside = top < 24, alignLeft = left + width < 220;
  if (active.inside !== inside) {
    sizeStyle.top = inside ? '2px' : '-24px';
    active.inside = inside;
  }
  if (active.alignLeft !== alignLeft) {
    sizeStyle.left = alignLeft ? '0' : 'auto';
    sizeStyle.right = alignLeft ? 'auto' : '0';
    active.alignLeft = alignLeft;
  }
  return selected;
};

// Scale is fixed for one drag. Keep the preceding size by value because
// the mapper reuses its regions. A language refresh passes no previous
// region, so it both reformats the current size and drops the old label.
function sizeRenderer(scale) {
  let priorW, priorH, priorText, currentText;
  return ({ w, h }, previous) => {
    const hit = previous && priorW === w && priorH === h;
    const text = hit ? priorText : formatSize(w, h, round(w * scale), round(h * scale));
    if (previous) {
      priorW = previous.w;
      priorH = previous.h;
      priorText = currentText;
    } else {
      priorW = priorH = priorText = undefined;
    }
    currentText = text;
    size.textContent = text;
  };
}
window.focus();
