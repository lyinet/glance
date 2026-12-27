// Real main window handlers with an isolated display and in-memory preferences.
const { start } = require('./ui-harness.js');

async function openTheme({ stored = null, dark = false, legacy = false, state = {}, commands = {} } = {}) {
  const stats = { reads: 0, writes: 0, changes: 0, listeners: 0 };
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
  const subscribe = handler => { notify = handler; stats.listeners++; };
  const display = { matches: dark };
  if (legacy) display.addListener = subscribe;
  else display.addEventListener = (type, handler) => { if (type === 'change') subscribe(handler); };
  const app = await start('index', state, commands, undefined, undefined, {
    matchMedia: query => query === '(prefers-color-scheme: dark)' ? display : null,
    localStorage: storage,
  });
  const root = app.document.documentElement.dataset;
  let theme = root.theme;
  Object.defineProperty(root, 'theme', {
    get: () => theme,
    set: value => { theme = value; stats.changes++; },
  });
  const change = app.id('ui-theme').onchange;
  const modes = ['system', 'light', 'dark'];
  const buttons = modes.map(mode => app.id('theme-' + mode));
  return {
    ...app, stats, storage, theme: () => root.theme,
    select(mode) {
      const target = buttons[modes.indexOf(mode)];
      for (const button of buttons) button.checked = button === target;
      change({ target });
    },
    system(matches) { display.matches = matches; notify(display); },
  };
}

module.exports = { openTheme };
