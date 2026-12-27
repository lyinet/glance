// Shared by frontend tests and the offline source benchmark. No app data or network.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '..', 'ui', file), 'utf8');
const attrs = tag => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, k, v]) => [k, v]));

// Only the DOM operations needed by the three startup paths and settings form.
function element(a = {}, text = '') {
  const classes = new Set();
  return {
    ...a, value: a.value || '', textContent: text, dataset: { i18n: a['data-i18n'] },
    style: { setProperty() {} }, focus() {}, addEventListener() {},
    getAttribute(key) { return this[key]; },
    setAttribute(key, value) { this[key] = value; },
    classList: {
      add: key => classes.add(key), remove: key => classes.delete(key), contains: key => classes.has(key),
      toggle: (key, on) => on ? classes.add(key) : classes.delete(key),
    },
    append(...items) { this.textContent += items.map(x => x.textContent ?? x).join(''); },
    replaceChildren(...items) { this.textContent = ''; this.append(...items); },
  };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

async function start(page, state, overrides = {}, lensListenerReady, mainScript) {
  const html = read(page + '.html');
  const nodes = [...html.matchAll(/<([a-z]\w*)([^>]*)>([^<]*)/g)].map(([, tag, rest, content]) => {
    const node = element(attrs(rest), content.trim());
    node.hidden = /\bhidden\b/.test(rest);
    node.tagName = tag.toUpperCase();
    return node;
  });
  const id = key => nodes.find(node => node.id === key);
  const form = nodes.find(node => node.tagName === 'FORM');
  if (form) form.elements = Object.fromEntries(nodes.filter(n => n.name).map(n => [n.name, n]));
  const document = {
    documentElement: nodes[0], body: element(), addEventListener() {},
    createElement: () => element(), getElementById: id,
    querySelector: selector => id(selector.slice(1)),
    querySelectorAll: selector => selector.startsWith('[') ? nodes.filter(n => selector.slice(1, -1) in n) : [],
  };
  const listeners = {};
  const frames = [];
  const handlers = {
    get_config: () => structuredClone(state),
    get_ui_lang: () => state.ui_lang,
    save_config: ({ config }) => { Object.assign(state, structuredClone(config)); },
    check_screen_permission: () => false, get_diagnostics: () => ({ version: 'test', total_translations: 0 }),
    review_count: () => 2, lexicon_words: () => [], lens_get_prefs: () => null,
    lens_selector_meta: () => ({ reselect: true, monitor_count: 2 }),
    ...overrides,
  };
  const context = vm.createContext({
    document, URL, console, localStorage: { getItem: () => null },
    setTimeout: () => 1, clearTimeout() {}, focus() {}, addEventListener() {},
    requestAnimationFrame: callback => frames.push(callback),
    __GLANCE_LENS_SESSION__: 42,
    __TAURI__: {
      event: { listen: async (name, cb) => {
        if (name === 'lens') await lensListenerReady;
        listeners[name] = cb;
      } },
      core: { invoke: async (command, args) => handlers[command]?.(args) },
    },
  });
  context.window = context;
  for (const [, file] of html.matchAll(/<script src="([^"]+)"/g)) {
    vm.runInContext(file === 'main.js' && mainScript != null ? mainScript : read(file), context, { filename: file });
  }
  await flush();
  return {
    document, window: context, id, form, locale: () => document.documentElement.lang,
    renderFrame: () => frames.splice(0).forEach(callback => callback()),
    emit: (event, payload) => listeners[event]({ payload }),
    save: () => form.onsubmit({ preventDefault() {} }),
  };
}

module.exports = { read, attrs, flush, start };
