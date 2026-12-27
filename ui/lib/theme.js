// Runs before style.css, independently of Tauri and the settings form.
(function () {
  'use strict';
  const storageKey = 'glance-theme';
  const system = window.matchMedia?.('(prefers-color-scheme: dark)');
  const root = document.documentElement;
  const normalize = value => value === 'light' || value === 'dark' ? value : 'system';
  let mode = 'system';
  try {
    mode = normalize(window.localStorage.getItem(storageKey));
  } catch {
    // Storage can be unavailable. System appearance still works.
  }

  function apply() {
    const theme = mode === 'system' ? (system?.matches ? 'dark' : 'light') : mode;
    if (root.dataset.theme !== theme) root.dataset.theme = theme;
  }
  apply();
  function systemChanged() {
    if (mode === 'system') apply();
  }
  if (system?.addEventListener) system.addEventListener('change', systemChanged);
  else system?.addListener?.(systemChanged);

  document.addEventListener('DOMContentLoaded', () => {
    const hint = document.getElementById('theme-hint');
    const warning = document.getElementById('theme-warning');
    for (const radio of document.getElementsByName('ui_theme')) {
      radio.checked = radio.value === mode;
    }
    document.getElementById('ui-theme').onchange = ({ target }) => {
      const next = normalize(target.value);
      if (mode === next) return;
      mode = next;
      apply();
      let saved = true;
      try {
        window.localStorage.setItem(storageKey, mode);
      } catch {
        saved = false;
      }
      if (warning.hidden !== saved) {
        hint.hidden = !saved;
        warning.hidden = saved;
      }
    };
  }, { once: true });
})();
