// Real main window handlers with an isolated display and in-memory preferences.
const { start } = require('./ui-harness.js');

async function openTheme({ stored = null, dark = false, legacy = false, state = {}, commands = {}, scripts } = {}) {
  const stats = { reads: 0, writes: 0, changes: 0, listeners: 0 };
  const activity = { queries: 0, snapshots: 0, notifications: 0, rootReads: 0 };
  const storage = {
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
      for (const button of buttons) button.checked = button === target;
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

module.exports = { openTheme };
