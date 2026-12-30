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

  // Startup and rejoining the system call apply(). Notifications never resubscribe.
  function apply(event) {
    let theme = mode;
    if (event) {
      if (theme !== 'system') return;
      theme = event.matches ? 'dark' : 'light';
    } else if (theme === 'system') {
      if (!system) {
        system = window.matchMedia?.('(prefers-color-scheme: dark)');
        addChange = system?.addEventListener;
      }
      // Rejoin only on a mode change. A missing query falls back to light for this attempt.
      if (typeof addChange === 'function') addChange.call(system, 'change', apply);
      else system?.addListener?.(apply);
      theme = system?.matches ? 'dark' : 'light';
    }
    // Only this script owns data-theme. Avoid reading it back through the DOM.
    if (theme === applied) return;
    root ??= document.documentElement;
    root.setAttribute('data-theme', theme);
    applied = theme;
  }
  apply();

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
        if (typeof addChange === 'function') system.removeEventListener?.('change', apply);
        else system?.removeListener?.(apply);
      }
      // Only system mode needs a fresh snapshot. A fixed choice is already a color.
      if (next === 'system') {
        apply();
      } else if (next !== applied) {
        root ??= document.documentElement;
        root.setAttribute('data-theme', next);
        applied = next;
      }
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
