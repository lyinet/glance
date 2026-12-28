// Runs before style.css, independently of Tauri and the settings form.
// Keep the page references for later events. Storage itself may need to be reacquired.
(function (window, document) {
  'use strict';
  const storageKey = 'glance-theme';
  const normalize = value => value === 'light' || value === 'dark' ? value : 'system';
  let storage, system, usesEventTarget, root;
  let applied = 'light'; // Initial data-theme in index.html, also the default CSS palette.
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
    root ??= document.documentElement;
    root.setAttribute('data-theme', theme);
    applied = theme;
  }
  function systemChanged(event) {
    if (mode === 'system') apply(event.matches ? 'dark' : 'light');
  }
  function followSystem() {
    system ??= window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!system) return 'light';
    // Cache the query's listener API, but always sample its current color on rejoin.
    usesEventTarget ??= typeof system.addEventListener === 'function';
    if (usesEventTarget) system.addEventListener('change', systemChanged);
    else system.addListener?.(systemChanged);
    return system.matches ? 'dark' : 'light';
  }
  apply(mode === 'system' ? followSystem() : mode);

  document.addEventListener('DOMContentLoaded', () => {
    // Native radios clear their peers. Also correct a selection restored by the WebView.
    const id = mode === 'dark' ? 'theme-dark' : mode === 'light' ? 'theme-light' : 'theme-system';
    const selected = document.getElementById(id);
    if (!selected.checked) selected.checked = true;
    let hint, warning, showingWarning = false;
    document.getElementById('ui-theme').onchange = ({ target }) => {
      const next = normalize(target.value);
      if (mode === next) return;
      const previous = mode;
      mode = next;
      if (previous === 'system') {
        if (usesEventTarget) system.removeEventListener?.('change', systemChanged);
        else system?.removeListener?.(systemChanged);
      }
      apply(next === 'system' ? followSystem() : next);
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
})(window, document);
