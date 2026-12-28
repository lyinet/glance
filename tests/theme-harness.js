// Real main window handlers with an isolated display and in-memory preferences.
const vm = require('node:vm');
const { read, attrs, start } = require('./ui-harness.js');

const initialTheme = (html = read('index.html')) => attrs(html.match(/<html\b[^>]*>/)[0])['data-theme'];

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

// All pages share the same accessors. Both APIs use the same counted write.
class ThemeDataset {
  constructor(stats) { this.stats = stats; }
  get theme() { return this.color; }
  set theme(value) { this.stats.changes++; this.color = value; }
}

class ThemeRoot {
  constructor(html, stats = { datasets: 0, changes: 0 }) {
    this.initial = initialTheme(html);
    this.data = new ThemeDataset(stats);
    this.data.color = this.initial;
  }
  get dataset() { this.data.stats.datasets++; return this.data; }
  setAttribute(key, value) {
    if (key !== 'data-theme') throw Error('unexpected attribute');
    this.data.theme = value;
  }
}

// Model the document before the stylesheet and body are parsed. Reset outside timing.
function themeStartup({ stored, dark, html }) {
  let listener, ready;
  const stats = { reads: 0, writes: 0, queries: 0, snapshots: 0, datasets: 0, changes: 0 };
  const root = new ThemeRoot(html, stats);
  const display = {
    get matches() { stats.snapshots++; return dark; },
    addEventListener(type, handler) {
      if (type !== 'change' || listener) throw Error('unexpected theme listener');
      listener = handler;
    },
    removeEventListener(type, handler) {
      if (type !== 'change' || listener !== handler) throw Error('wrong theme listener');
      listener = undefined;
    },
  };
  const window = {
    localStorage: themeStorage(stored, stats),
    matchMedia(query) {
      stats.queries++;
      if (query === '(prefers-color-scheme: dark)') return display;
    },
  };
  const document = {
    documentElement: root,
    addEventListener(type, handler) { if (type === 'DOMContentLoaded') ready = handler; },
  };
  function reset() {
    root.data.color = root.initial;
    listener = ready = undefined;
  }
  return {
    window, document, stats, reset, theme: () => root.data.color,
    get ready() { return ready; },
    get listener() { return listener; },
  };
}

// Replay just the DOMContentLoaded handler against a fresh radio selection.
// Keep script loading, the pre-paint decision and the rest of the app out of timing.
function themeControls({ stored, initial = 'system', script = read('lib/theme.js'), html }) {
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
    documentElement: new ThemeRoot(html),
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

module.exports = { openTheme, themeControls, initialTheme, themeStartup };
