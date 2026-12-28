// Runs before style.css, independently of Tauri and the settings form.
(function () {
  'use strict';
  const storageKey = 'glance-theme';
  const dataset = document.documentElement.dataset;
  const normalize = value => value === 'light' || value === 'dark' ? value : 'system';
  let storage, system, applied;
  let mode = 'system';
  try {
    storage = window.localStorage;
    mode = normalize(storage.getItem(storageKey));
  } catch {
    storage = undefined; // Retry on the next explicit choice.
  }

  // Only this script owns data-theme. Avoid reading it back through the DOM.
  function apply(theme) {
    if (theme === applied) return;
    dataset.theme = theme;
    applied = theme;
  }
  function systemChanged(event) {
    if (mode === 'system') apply(event.matches ? 'dark' : 'light');
  }
  function sync(previous) {
    if (mode === 'system') {
      system ??= window.matchMedia?.('(prefers-color-scheme: dark)');
      if (system?.addEventListener) system.addEventListener('change', systemChanged);
      else system?.addListener?.(systemChanged);
      // The system may have changed while we were unsubscribed.
      apply(system?.matches ? 'dark' : 'light');
    } else {
      if (previous === 'system') {
        if (system?.removeEventListener) system.removeEventListener('change', systemChanged);
        else system?.removeListener?.(systemChanged);
      }
      apply(mode);
    }
  }
  sync();

  document.addEventListener('DOMContentLoaded', () => {
    // Native radios clear their peers. Also correct a selection restored by the WebView.
    const selected = document.getElementById(`theme-${mode}`);
    if (!selected.checked) selected.checked = true;
    let hint, warning, showingWarning = false;
    document.getElementById('ui-theme').onchange = ({ target }) => {
      const next = normalize(target.value);
      if (mode === next) return;
      const previous = mode;
      mode = next;
      sync(previous);
      let failed = false;
      try {
        storage ??= window.localStorage;
        storage.setItem(storageKey, mode);
      } catch {
        storage = undefined;
        failed = true;
      }
      if (showingWarning !== failed) {
        hint ??= document.getElementById('theme-hint');
        warning ??= document.getElementById('theme-warning');
        hint.hidden = failed;
        warning.hidden = !failed;
        showingWarning = failed;
      }
    };
  }, { once: true });
})();
