// Real main window handlers with an isolated display and in-memory preferences.
const vm = require('node:vm');
const { read, start } = require('./ui-harness.js');

function themeStorage(stored, stats) {
  return {
    value: stored, blocked: false,
    getItem(key) {
      if (key !== 'glance-theme') throw Error('unexpected read');
      stats.reads++;
      return this.value;
    },
    setItem(key, value) {
      if (key !== 'glance-theme') throw Error('unexpected write');
      if (this.blocked) throw Error('storage unavailable');
      stats.writes++;
      this.value = value;
    },
  };
}

// Replay just the DOMContentLoaded handler against a fresh radio selection.
// Keep script loading, the pre-paint decision and the rest of the app out of timing.
function themeControls({ stored, initial = 'system', script = read('lib/theme.js') }) {
  let ready, selected, hidden = true;
  const counts = { lookups: 0, checkedWrites: 0, statusReads: 0, statusWrites: 0 };
  const group = {}, hint = { hidden: false };
  const warning = {
    get hidden() { counts.statusReads++; return hidden; },
    set hidden(value) { counts.statusWrites++; hidden = value; },
  };
  const nodes = { 'ui-theme': group, 'theme-hint': hint, 'theme-warning': warning };
  const radios = ['system', 'light', 'dark'].map(value => {
    const radio = {
      value,
      get checked() { return selected === value; },
      set checked(on) {
        counts.checkedWrites++;
        if (on) selected = value;
        else if (selected === value) selected = null;
      },
    };
    nodes['theme-' + value] = radio;
    return radio;
  });
  const document = {
    documentElement: { dataset: {} },
    addEventListener(type, handler) { if (type === 'DOMContentLoaded') ready = handler; },
    getElementsByName(name) { counts.lookups++; return name === 'ui_theme' ? radios : []; },
    getElementById(id) { counts.lookups++; return nodes[id]; },
  };
  const stats = { reads: 0, writes: 0 };
  const storage = themeStorage(stored, stats);
  vm.runInNewContext(script, { document, window: { localStorage: storage } });
  return {
    counts, group, storage, stats, hint, nodes, selected: () => selected, warningHidden: () => hidden,
    theme: () => document.documentElement.dataset.theme,
    bind() { selected = initial; ready(); },
  };
}

async function openTheme({ stored = null, dark = false, legacy = false, state = {}, commands = {}, scripts } = {}) {
  const stats = { reads: 0, writes: 0, changes: 0, listeners: 0 };
  const activity = { queries: 0, snapshots: 0, notifications: 0, rootReads: 0 };
  const storage = themeStorage(stored, stats);
  let notify;
  const subscribe = handler => {
    if (notify) throw Error('duplicate listener');
    notify = handler;
    stats.listeners++;
  };
  const unsubscribe = handler => {
    if (handler !== notify) throw Error('wrong listener');
    notify = undefined;
    stats.listeners--;
  };
  const display = { get matches() { activity.snapshots++; return dark; } };
  if (legacy) {
    display.addListener = subscribe;
    display.removeListener = unsubscribe;
  } else {
    display.addEventListener = (type, handler) => { if (type === 'change') subscribe(handler); };
    display.removeEventListener = (type, handler) => { if (type === 'change') unsubscribe(handler); };
  }
  const app = await start('index', state, commands, undefined, scripts, {
    matchMedia(query) {
      if (query !== '(prefers-color-scheme: dark)') return null;
      activity.queries++;
      return display;
    },
    localStorage: storage,
  });
  const root = app.document.documentElement.dataset;
  let theme = root.theme;
  Object.defineProperty(root, 'theme', {
    get: () => { activity.rootReads++; return theme; },
    set: value => { theme = value; stats.changes++; },
  });
  const change = app.id('ui-theme').onchange;
  const modes = ['system', 'light', 'dark'];
  const buttons = modes.map(mode => app.id('theme-' + mode));
  // Keep synthetic event allocation out of the timed path, as for radio events.
  const lightEvent = { matches: false }, darkEvent = { matches: true };
  return {
    ...app, stats, activity, storage, theme: () => theme,
    select(mode) {
      const target = buttons[modes.indexOf(mode)];
      target.checked = true;
      change({ target });
    },
    system(matches) {
      dark = matches;
      if (notify) {
        activity.notifications++;
        notify(matches ? darkEvent : lightEvent);
      }
    },
  };
}

module.exports = { openTheme, themeControls };
