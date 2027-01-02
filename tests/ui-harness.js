// Shared by frontend tests and the offline source benchmark. No app data or network.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '..', 'ui', file), 'utf8');
const attrs = tag => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, k, v]) => [k, v]));

// Only the DOM operations needed by the startup paths, settings and wordbook.
function element(a = {}, text = '') {
  const classes = new Set((a.class || '').split(' ').filter(Boolean));
  // Element-only rows reflect edits to a child, including in-place keycap changes.
  let elementsOnly = !text;
  return {
    ...a, value: a.value || '', children: [], scrollTop: 0,
    dataset: { i18n: a['data-i18n'], tab: a['data-tab'], filter: a['data-filter'],
      hfilter: a['data-hfilter'], grade: a['data-grade'] },
    get className() { return [...classes].join(' '); },
    set className(value) {
      classes.clear();
      for (const name of value.split(' ')) if (name) classes.add(name);
    },
    get firstElementChild() { return this.children[0]; },
    get lastElementChild() { return this.children.at(-1); },
    get textContent() {
      return elementsOnly && this.children.length ? this.children.map(child => child.textContent).join('') : text;
    },
    set textContent(value) {
      for (const child of this.children) {
        if (child.parent === this) child.parent = child.previousElementSibling = child.nextElementSibling = null;
      }
      text = value;
      elementsOnly = !value;
      this.children = [];
      this.lastChild = null;
    },
    style: { setProperty() {} }, focus() {},
    addEventListener(type, handler) {
      if (type === 'focusin') (this.focusListeners ??= []).push(handler);
    },
    scrollIntoView() {},
    select() { this.selectionStart = 0; this.selectionEnd = this.value.length; },
    click() {
      const event = { target: this, detail: 0, stopPropagation() { this.stopped = true; } };
      let result;
      for (let node = this; node && !event.stopped; node = node.parent) {
        if (node.onclick) result = node.onclick(event);
      }
      return result;
    },
    closest(selector) {
      if (selector.split(', ').some(c => classes.has(c.slice(1)))) return this;
      return this.parent?.closest(selector) ?? null;
    },
    contains(node) { return this === node || this.children.some(child => child.contains(node)); },
    remove() {
      if (!this.parent) return;
      const { parent, previousElementSibling: prev, nextElementSibling: next } = this;
      parent.children = parent.children.filter(n => n !== this);
      if (prev) prev.nextElementSibling = next;
      if (next) next.previousElementSibling = prev;
      if (parent.lastChild === this) parent.lastChild = prev;
      this.parent = this.previousElementSibling = this.nextElementSibling = null;
    },
    getAttribute(key) { return this[key]; },
    setAttribute(key, value) {
      this[key] = value;
      if (key === 'data-theme') this.dataset.theme = value;
    },
    removeAttribute(key) { delete this[key]; },
    classList: {
      add: key => classes.add(key), remove: (...keys) => keys.forEach(key => classes.delete(key)),
      contains: key => classes.has(key),
      replace(from, to) {
        if (!classes.delete(from)) return false;
        classes.add(to);
        return true;
      },
      toggle(key, on = !classes.has(key)) {
        if (on) classes.add(key);
        else classes.delete(key);
        return !!on;
      },
    },
    append(...items) {
      for (const x of items) {
        if (elementsOnly && (x.nodeType === 11 || typeof x !== 'object')) {
          text = this.textContent;
          elementsOnly = false;
        }
        if (x.nodeType === 11) {
          text += x.textContent;
          for (const child of x.children) { child.parent = this; this.children.push(child); }
          this.lastChild = x.lastChild;
          x.textContent = '';
        } else if (typeof x === 'object') {
          x.parent = this;
          x.previousElementSibling = this.lastElementChild;
          if (x.previousElementSibling) x.previousElementSibling.nextElementSibling = x;
          this.children.push(x);
          this.lastChild = x;
          if (!elementsOnly) text += x.textContent;
        } else {
          text += x;
          this.lastChild = {
            length: String(x).length,
            appendData(value) { this.length += value.length; text += value; },
          };
        }
      }
    },
    replaceChildren(...items) { this.textContent = ''; this.append(...items); },
    querySelectorAll(selector) {
      const key = selector.slice(1);
      const found = [];
      for (const child of this.children) {
        if (child.classList.contains(key)) found.push(child);
        found.push(...child.querySelectorAll(selector));
      }
      return found;
    },
    querySelector(selector) {
      for (const child of this.children) {
        if (child.classList.contains(selector.slice(1)) || child.tagName === selector.toUpperCase()) return child;
        const match = child.querySelector(selector);
        if (match) return match;
      }
    },
  };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

async function start(page, state, overrides = {}, lensListenerReady, scripts, browser = {}) {
  const html = scripts?.[page + '.html'] ?? read(page + '.html');
  const selected = new Map();
  const nodes = [...html.matchAll(/<([a-z]\w*)([^>]*)>([^<]*)/g)].map(([, tag, rest, content]) => {
    const node = element(attrs(rest), content.trim().replaceAll('&amp;', '&'));
    if (tag === 'html' && node['data-theme']) node.dataset.theme = node['data-theme'];
    node.hidden = /\shidden(?:\s|$)/.test(rest);
    if (/\sdisabled(?:\s|$)/.test(rest)) node.disabled = true;
    if (node.type === 'radio') {
      if (/\schecked(?:\s|$)/.test(rest)) selected.set(node.name, node);
      Object.defineProperty(node, 'checked', {
        get: () => selected.get(node.name) === node,
        set(value) {
          if (value) selected.set(node.name, node);
          else if (this.checked) selected.delete(node.name);
        },
      });
    }
    if (node.tabindex != null) node.tabIndex = Number(node.tabindex);
    node.tagName = tag.toUpperCase();
    return node;
  });
  const id = key => nodes.find(node => node.id === key);
  const grades = nodes.filter(n => n.dataset.grade);
  if (id('rv-bar')) {
    id('rv-bar').append(element());
    for (const grade of grades) grade.append(element({ tagName: 'SMALL' }));
    id('rv-grades').append(...grades);
  }
  function focus() {
    if (document.activeElement === this) return;
    document.activeElement?.onblur?.();
    document.activeElement = this;
    this.onfocus?.();
    for (let node = this; node; node = node.parent) {
      if (!node.focusListeners) continue;
      for (const handler of node.focusListeners) handler.call(node, { target: this });
    }
  }
  for (const node of nodes) node.focus = focus;
  const form = nodes.find(node => node.tagName === 'FORM');
  if (form) {
    form.elements = Object.fromEntries(nodes.filter(n => n.name).map(n => [n.name, n]));
    // Static form selects have consecutive options. Keep the actual nodes so
    // language changes are visible through select.options in transfer previews.
    for (let i = 0; i < nodes.length; i++) {
      const select = nodes[i];
      if (select.tagName !== 'SELECT' || !select.name || nodes[i + 1]?.tagName !== 'OPTION') continue;
      select.options = [];
      while (nodes[i + 1]?.tagName === 'OPTION') select.options.push(nodes[++i]);
    }
    // 'invalid' does not bubble. Only a capture listener can reveal a filtered field.
    const capture = {};
    form.addEventListener = (type, handler, useCapture) => {
      if (useCapture === true) capture[type] = handler;
    };
    form.reportInvalid = target => capture.invalid?.({ target });
  }
  const events = {};
  const document = {
    documentElement: nodes[0], body: element(),
    addEventListener(name, handler) { events[name] = handler; },
    dispatchEvent(event) { events[event.type]?.(event); },
    createElement(tag) {
      const node = element({ tagName: tag.toUpperCase() });
      node.focus = focus;
      return node;
    },
    createDocumentFragment: () => element({ nodeType: 11 }), getElementById: id,
    getElementsByName: name => nodes.filter(node => node.name === name),
    querySelector(selector) {
      if (selector === '.review .rv-actions') return nodes.find(n => n.classList.contains('rv-actions'));
      return id(selector.slice(1));
    },
    querySelectorAll(selector) {
      if (selector === '.seg button') return nodes.filter(n => n.dataset.tab);
      if (selector === '#lex-filters .fpill') return nodes.filter(n => n.dataset.filter);
      if (selector === '#hist-filters .fpill') return nodes.filter(n => n.dataset.hfilter);
      if (selector === '.rv-grade') return grades;
      if (!selector.startsWith('[')) return [];
      const key = selector.slice(1, -1);
      return nodes.filter(node => key in node);
    },
  };
  const listeners = {}, windowEvents = {};
  const frames = [];
  let frameRequests = 0;
  const handlers = {
    window_startup_status: () => ({ pinned: false, hotkey_errors: [] }),
    is_pinned: () => false,
    get_config: () => structuredClone(state),
    get_ui_lang: () => state.ui_lang,
    save_config: ({ config }) => { Object.assign(state, structuredClone(config)); },
    check_screen_permission: () => false, get_diagnostics: () => ({ version: 'test', total_translations: 0 }),
    window_focus_snapshot: ({ revision }) => revision === 0
      ? { revision: 0, due: 2 } : { revision: 0, due: 2, words: [] },
    review_count: () => 2, tag_plans: () => [], lexicon_words: () => [], lens_get_prefs: () => null,
    lens_selector_meta: () => ({
      reselect: true, monitor_count: 2, revision: 1, width: 1440, height: 900,
      scale: 2, min_width: 24, min_height: 12,
    }),
    ...overrides,
  };
  const context = vm.createContext({
    document, URL, console, performance, TextEncoder, TextDecoder, localStorage: { getItem: () => null, setItem() {} },
    ...browser,
    Option: function (label, value) { return element({ value }, label); },
    setTimeout: browser.setTimeout ?? (() => 1), clearTimeout: browser.clearTimeout ?? (() => {}), focus() {},
    innerWidth: 1440, innerHeight: 900,
    addEventListener(name, handler) { (windowEvents[name] ??= []).push(handler); },
    dispatchEvent(event) { for (const handler of windowEvents[event.type] || []) handler(event); },
    requestAnimationFrame(callback) { frameRequests++; return frames.push(callback); },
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
  if (typeof scripts === 'string') scripts = { 'main.js': scripts };
  for (const [, file] of html.matchAll(/<script src="([^"]+)"/g)) {
    vm.runInContext(scripts?.[file] ?? read(file), context, { filename: file });
  }
  document.dispatchEvent({ type: 'DOMContentLoaded' });
  await flush();
  return {
    document, window: context, id, form, locale: () => document.documentElement.lang,
    keydown(key, flags = {}) {
      const event = { key, preventDefault() { this.defaultPrevented = true; }, ...flags };
      const active = document.activeElement;
      events.keydown(event);
      if (!event.defaultPrevented && !event.isComposing && !event.metaKey && !event.ctrlKey &&
          !event.altKey && active?.tagName === 'BUTTON' && ['Enter', ' '].includes(key)) active.click();
      return !!event.defaultPrevented;
    },
    frameRequests: () => frameRequests,
    pendingFrames: () => frames.length,
    renderFrame: () => frames.splice(0).forEach(callback => callback()),
    emit: (event, payload) => listeners[event]({ payload }),
    save: () => form.onsubmit({ preventDefault() {} }),
  };
}

module.exports = { read, attrs, flush, start };
