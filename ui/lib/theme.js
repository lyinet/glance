// Runs before style.css, independently of Tauri and the settings form.
// Keep the page references for later events. Storage itself may need to be reacquired.
(function (window, document) {
  'use strict';
  const storageKey = 'glance-theme';
  let storage, system, addChange, root;
  let applied = 'light'; // Initial data-theme in index.html, also the default CSS palette.
  let mode = 'system';
  try {
    storage = window.localStorage;
    const stored = storage.getItem(storageKey);
    if (stored === 'dark' || stored === 'light') mode = stored;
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
    if (!system) {
      system = window.matchMedia?.('(prefers-color-scheme: dark)');
      if (!system) return 'light';
      // Keep the method with its receiver, but resample the color on every rejoin.
      addChange = system.addEventListener;
    }
    if (typeof addChange === 'function') addChange.call(system, 'change', systemChanged);
    else system.addListener?.(systemChanged);
    return system.matches ? 'dark' : 'light';
  }
  apply(mode === 'system' ? followSystem() : mode);

  // Share the script's scope with the change handler. Look up the hints only on failure.
  let hint, warning, showingWarning = false;
  document.addEventListener('DOMContentLoaded', () => {
    // Native radios clear their peers. Also correct a selection restored by the WebView.
    const id = mode === 'dark' ? 'theme-dark' : mode === 'light' ? 'theme-light' : 'theme-system';
    const selected = document.getElementById(id);
    if (!selected.checked) selected.checked = true;
    document.getElementById('ui-theme').onchange = ({ target }) => {
      const value = target.value;
      const next = value === 'dark' || value === 'light' ? value : 'system';
      if (mode === next) return;
      const previous = mode;
      mode = next;
      if (previous === 'system') {
        if (typeof addChange === 'function') system.removeEventListener?.('change', systemChanged);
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
