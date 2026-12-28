// Runs before style.css, independently of Tauri and the settings form.
(function () {
  'use strict';
  const storageKey = 'glance-theme';
  const root = document.documentElement;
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
    root.dataset.theme = theme;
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
    const hint = document.getElementById('theme-hint');
    const warning = document.getElementById('theme-warning');
    for (const radio of document.getElementsByName('ui_theme')) {
      radio.checked = radio.value === mode;
    }
    document.getElementById('ui-theme').onchange = ({ target }) => {
      const next = normalize(target.value);
      if (mode === next) return;
      const previous = mode;
      mode = next;
      sync(previous);
      let saved = true;
      try {
        storage ??= window.localStorage;
        storage.setItem(storageKey, mode);
      } catch {
        storage = undefined;
        saved = false;
      }
      if (warning.hidden !== saved) {
        hint.hidden = !saved;
        warning.hidden = saved;
      }
    };
  }, { once: true });
})();
