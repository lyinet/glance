const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { read, attrs } = require('./ui-harness.js');
const { openTheme, themeControls, themeStartup } = require('./theme-harness.js');
const messages = require('../ui/lib/messages.js');

test('pre-paint theme runs before CSS and needs neither Tauri nor the settings DOM', () => {
  const html = read('index.html');
  assert.match(html, /<script src="lib\/theme.js"><\/script>\s*<link rel="stylesheet"/);
  for (const [stored, dark, expected] of [
    [null, true, 'dark'], ['dark', false, 'dark'], ['light', true, 'light'],
    ['system', false, 'light'], ['toString', true, 'dark'], [null, undefined, 'light'],
  ]) {
    const { document } = themeStartup({ stored, dark, html });
    const window = {
      get localStorage() {
        if (stored === null) throw Error('blocked');
        return { getItem: () => stored };
      },
    };
    if (dark !== undefined) window.matchMedia = () => ({ matches: dark });
    vm.runInNewContext(read('lib/theme.js'), { document, window });
    assert.equal(document.documentElement.dataset.theme, expected);
  }
});

test('pre-paint only writes dark and later changes never request a DOMStringMap', () => {
  const script = new vm.Script(read('lib/theme.js'));
  for (const stored of [null, 'invalid', 'system', 'light', 'dark']) {
    for (const dark of [false, true]) {
      const page = themeStartup({ stored, dark });
      const follows = stored !== 'dark' && stored !== 'light';
      const startsDark = follows ? dark : stored === 'dark';
      const root = page.document.documentElement;
      let rootReads = 0;
      Object.defineProperty(page.document, 'documentElement', { get() { rootReads++; return root; } });
      script.runInNewContext({ window: page.window, document: page.document });
      assert.equal(page.theme(), startsDark ? 'dark' : 'light');
      assert.equal(rootReads, +startsDark);
      assert.equal(typeof page.ready, 'function');
      assert.deepEqual(page.stats, {
        reads: 1, writes: 0, queries: +follows, snapshots: +follows, datasets: 0, changes: +startsDark,
      });
      if (follows) {
        for (const matches of [dark, !dark, !dark, dark]) page.listener({ matches });
        assert.equal(page.theme(), dark ? 'dark' : 'light');
        assert.equal(rootReads, 1);
        assert.equal(page.stats.datasets, 0);
        assert.equal(page.stats.changes, +startsDark + 2);
        assert.equal(page.stats.writes, 0);
      } else {
        assert.equal(page.listener, undefined);
      }
    }
  }
});

test('theme captures both browser globals once but retries storage on the same window', () => {
  const script = new vm.Script(read('lib/theme.js'));
  for (const stored of [null, 'light', 'dark']) {
    const page = themeStartup({ stored, dark: true });
    const group = {}, warning = { hidden: true };
    const nodes = { 'ui-theme': group, 'theme-warning': warning, 'theme-hint': {},
      ['theme-' + (stored ?? 'system')]: { checked: false } };
    page.document.getElementById = id => nodes[id];
    let windows = 0, documents = 0;
    script.runInNewContext({
      get window() { windows++; return page.window; },
      get document() { documents++; return page.document; },
    });
    assert.deepEqual([windows, documents], [1, 1]);
    page.ready();
    const select = value => group.onchange({ target: { value } });
    page.window.localStorage.blocked = true;
    select(stored === 'dark' ? 'light' : 'dark');
    assert.equal(warning.hidden, false);
    let saved;
    page.window.localStorage = { setItem(key, value) { saved = [key, value]; } };
    select('system');
    assert.deepEqual(saved, ['glance-theme', 'system']);
    assert.equal(page.theme(), 'dark');
    assert.equal(warning.hidden, true);
    assert.deepEqual([windows, documents], [1, 1]);
  }
});

test('system follows live changes; explicit modes ignore them and restart independently', async () => {
  for (const legacy of [false, true]) {
    const app = await openTheme({ legacy, stored: 'unknown' });
    assert.equal(app.locale(), 'en');
    assert.equal(app.id('theme-system').checked, true);
    assert.equal(app.theme(), 'light');
    app.system(true);
    assert.equal(app.theme(), 'dark');
    app.select('dark');
    app.system(false);
    app.select('dark');
    assert.equal(app.theme(), 'dark');
    assert.deepEqual(app.stats, { reads: 1, writes: 1, changes: 1, listeners: 0 });
    const restarted = await openTheme({ stored: app.storage.value });
    assert.equal(restarted.id('theme-dark').checked, true);
    assert.equal(restarted.theme(), 'dark');
    restarted.select('light');
    restarted.system(true);
    assert.equal(restarted.theme(), 'light');
    restarted.select('system');
    assert.equal(restarted.theme(), 'dark');
    restarted.system(false);
    assert.equal(restarted.theme(), 'light');
    assert.equal(restarted.storage.value, 'system');
    assert.deepEqual(restarted.stats, { reads: 1, writes: 2, changes: 3, listeners: 1 });
  }
});

test('media notifications use only the event color and ignore queued events after leaving system mode', () => {
  const script = new vm.Script(read('lib/theme.js'));
  for (const legacy of [false, true]) {
    const page = themeStartup({ stored: 'system', dark: false });
    const { window, document, stats } = page;
    if (legacy) {
      const query = window.matchMedia;
      window.matchMedia = name => {
        const display = query(name);
        return {
          get matches() { return display.matches; },
          addListener(fn) { display.addEventListener('change', fn); },
          removeListener(fn) { display.removeEventListener('change', fn); },
        };
      };
    }
    const group = {};
    document.getElementById = id => ({ 'ui-theme': group, 'theme-system': { checked: true } })[id];
    script.runInNewContext({ window, document });
    page.ready();
    const notify = page.listener;
    let reads = 0;
    const event = { get matches() { reads++; return true; } };
    for (const fixed of ['dark', 'light']) {
      // The query stays light even while the event reports dark.
      notify(event);
      notify(event);
      assert.equal(page.theme(), 'dark');
      assert.equal(page.listener, notify);
      group.onchange({ target: { value: fixed } });
      assert.equal(page.listener, undefined);
      notify({ get matches() { assert.fail('read a late notification'); } });
      assert.equal(page.theme(), fixed);
      group.onchange({ target: { value: 'system' } });
      assert.equal(page.listener, notify);
      assert.equal(page.theme(), 'light');
    }
    assert.equal(reads, 4);
    assert.deepEqual(stats, { reads: 1, writes: 4, queries: 1, snapshots: 3, datasets: 0, changes: 4 });
  }
});

test('fixed choices share the cached root and last color with system mode', () => {
  const page = themeStartup({ stored: 'light', dark: true });
  const { document, window, stats } = page;
  const root = document.documentElement;
  let rootReads = 0;
  Object.defineProperty(document, 'documentElement', { get() { rootReads++; return root; } });
  const group = {};
  document.getElementById = id => ({ 'ui-theme': group, 'theme-light': { checked: true } })[id];
  vm.runInNewContext(read('lib/theme.js'), { document, window });
  page.ready();
  assert.equal(rootReads, 0);
  const select = value => group.onchange({ target: { value } });
  for (const color of ['dark', 'light', 'dark']) {
    select(color);
    select(color);
    assert.equal(page.theme(), color);
    assert.equal(window.localStorage.value, color);
  }
  assert.deepEqual(stats, { reads: 1, writes: 3, queries: 0, snapshots: 0, datasets: 0, changes: 3 });
  select('system'); // Already dark.
  assert.equal(stats.changes, 3);
  page.listener({ matches: false });
  select('light'); // Already light, but still unsubscribe and save.
  assert.equal(page.listener, undefined);
  assert.equal(window.localStorage.value, 'light');
  assert.equal(stats.changes, 4);
  select('system'); // The fresh snapshot is dark again.
  assert.equal(page.theme(), 'dark');
  assert.equal(rootReads, 1);
  assert.deepEqual(stats, { reads: 1, writes: 6, queries: 1, snapshots: 2, datasets: 0, changes: 5 });
});

test('fixed startup defers media queries and every rejoin takes exactly one fresh snapshot', async () => {
  for (const legacy of [false, true]) {
    const app = await openTheme({ stored: 'dark', legacy });
    app.select('light');
    app.system(true);
    assert.deepEqual(app.activity, { queries: 0, snapshots: 0, notifications: 0, rootReads: 0 });
    assert.equal(app.stats.listeners, 0);
    for (let i = 1; i <= 5; i++) {
      app.select('system');
      app.select('system');
      assert.equal(app.theme(), 'dark');
      assert.equal(app.stats.listeners, 1);
      app.system(false);
      app.system(false);
      assert.equal(app.theme(), 'light');
      app.select('light');
      app.system(true);
      assert.equal(app.theme(), 'light');
      assert.deepEqual(app.stats, { reads: 1, writes: 1 + 2 * i, changes: 1 + 2 * i, listeners: 0 });
      assert.deepEqual(app.activity, { queries: 1, snapshots: i, notifications: 2 * i, rootReads: 0 });
    }
  }
});

test('joining without matchMedia falls back to light and a later join uses the live display', () => {
  const page = themeStartup({ stored: 'dark', dark: true });
  const { window, document, stats } = page;
  const matchMedia = window.matchMedia;
  delete window.matchMedia;
  const group = {}, dark = {};
  document.getElementById = id => ({ 'ui-theme': group, 'theme-dark': dark })[id];
  vm.runInNewContext(read('lib/theme.js'), { window, document });
  page.ready();
  const choose = value => group.onchange({ target: { value } });
  assert.equal(page.theme(), 'dark');
  choose('system');
  assert.equal(page.theme(), 'light');
  assert.equal(window.localStorage.value, 'system');
  assert.equal(page.listener, undefined);

  window.matchMedia = matchMedia;
  choose('light');
  choose('system');
  assert.equal(page.theme(), 'dark');
  const notify = page.listener;
  notify({ matches: false });
  assert.equal(page.theme(), 'light');
  assert.deepEqual([stats.queries, stats.snapshots, stats.writes], [1, 1, 3]);

  choose('dark');
  assert.equal(page.listener, undefined);
  notify({ matches: false });
  assert.equal(page.theme(), 'dark');
  choose('system'); // Same color, but resubscribe and take one fresh snapshot.
  assert.equal(page.listener, notify);
  assert.equal(page.theme(), 'dark');
  assert.deepEqual([stats.queries, stats.snapshots, stats.writes, stats.changes], [1, 2, 5, 5]);
});

test('rejoining reads the subscription method once and keeps its media query receiver', () => {
  const script = new vm.Script(read('lib/theme.js'));
  for (const legacy of [false, true]) {
    const page = themeStartup({ stored: 'dark', dark: false });
    const group = {};
    page.document.getElementById = id => ({ 'ui-theme': group, 'theme-dark': {} })[id];
    let queries = 0, snapshots = 0, addReads = 0, removeReads = 0, listener;
    const display = {
      get matches() {
        assert.equal(typeof listener, 'function', 'subscribe before taking the snapshot');
        snapshots++;
        return this.dark;
      },
      get addEventListener() {
        addReads++;
        return legacy ? undefined : function (type, fn) {
          assert.equal(this, display);
          assert.equal(type, 'change');
          assert.equal(listener, undefined);
          listener = fn;
        };
      },
      get removeEventListener() {
        removeReads++;
        return legacy ? undefined : function (type, fn) {
          assert.equal(this, display);
          assert.equal(type, 'change');
          assert.equal(fn, listener);
          listener = undefined;
        };
      },
      addListener(fn) {
        assert.ok(legacy);
        assert.equal(this, display);
        assert.equal(listener, undefined);
        listener = fn;
      },
      removeListener(fn) {
        assert.ok(legacy);
        assert.equal(this, display);
        assert.equal(fn, listener);
        listener = undefined;
      },
    };
    page.window.matchMedia = () => ++queries === 1 ? null : display;
    script.runInNewContext({ document: page.document, window: page.window });
    page.ready();
    const choose = value => group.onchange({ target: { value } });
    choose('system');
    assert.equal(page.theme(), 'light');
    choose('dark');
    for (const [i, matches] of [true, false, true, false].entries()) {
      display.dark = matches;
      choose('system');
      assert.equal(typeof listener, 'function');
      assert.equal(snapshots, i + 1);
      assert.equal(page.theme(), matches ? 'dark' : 'light');
      const late = listener;
      choose('dark');
      assert.equal(listener, undefined);
      late({ matches: false });
      assert.equal(page.theme(), 'dark');
    }
    assert.equal(queries, 2);
    assert.deepEqual([addReads, removeReads], legacy ? [1, 0] : [1, 4]);
  }
});

test('stored and selected themes accept the same two fixed colors and otherwise follow the system', () => {
  for (const value of ['dark', 'light', 'system', 'toString', 'DARK', '', null]) {
    const expected = value === 'dark' || value === 'light' ? value : 'system';
    const initial = themeControls({ stored: value });
    initial.bind();
    assert.equal(initial.selected(), expected);
    const changed = themeControls({ stored: expected === 'dark' ? 'light' : 'dark' });
    changed.bind();
    changed.group.onchange({ target: { value } });
    assert.equal(changed.storage.value, expected);
    assert.equal(changed.theme(), initial.theme());
    assert.equal(changed.stats.writes, 1);
  }
});

test('theme binding corrects restored radios with at most one write and leaves storage alone', () => {
  for (const stored of [null, 'invalid', 'system', 'dark', 'light']) {
    const mode = stored === 'dark' || stored === 'light' ? stored : 'system';
    for (const initial of ['system', 'light', 'dark']) {
      const controls = themeControls({ stored, initial });
      controls.bind();
      assert.equal(controls.selected(), mode);
      assert.equal(controls.storage.value, stored);
      assert.deepEqual(controls.stats, { reads: 1, writes: 0 });
      assert.equal(typeof controls.group.onchange, 'function');
      assert.deepEqual(controls.counts, {
        lookups: 2, checkedWrites: Number(mode !== initial), statusReads: 0, statusWrites: 0,
      });
    }
  }
});

test('the save warning is untouched until failure and updates only when the outcome changes', () => {
  const controls = themeControls({ stored: 'light' });
  const { group, storage, counts, nodes } = controls;
  controls.bind();
  const select = mode => group.onchange({ target: nodes['theme-' + mode] });
  select('dark');
  select('system');
  assert.equal(storage.value, 'system');
  assert.equal(counts.lookups, 2);
  assert.equal(counts.statusReads, 0);
  assert.equal(counts.statusWrites, 0);
  for (let cycle = 1; cycle <= 2; cycle++) {
    storage.blocked = true;
    select('light');
    select('dark');
    assert.equal(controls.warningHidden(), false);
    assert.equal(controls.hint.hidden, true);
    assert.equal(storage.value, 'system');
    assert.equal(counts.statusWrites, cycle * 2 - 1);
    storage.blocked = false;
    select('light');
    select('system');
    assert.equal(controls.warningHidden(), true);
    assert.equal(controls.hint.hidden, false);
    assert.equal(storage.value, 'system');
    assert.equal(counts.statusWrites, cycle * 2);
    assert.equal(counts.lookups, 4);
  }
});

test('a same-color choice keeps its save warning across system and language changes', async () => {
  const state = { model: 'example', base_url: 'http://localhost:1234', temperature: 0.2 };
  const app = await openTheme({ dark: true, state });
  await app.emit('open-settings');
  const hint = app.id('theme-hint'), warning = app.id('theme-warning');
  const dark = app.id('theme-dark');
  assert.equal(app.locale(), 'en');
  app.storage.blocked = true;
  dark.focus();
  app.select('dark');
  assert.equal(app.document.activeElement, dark);
  assert.equal(app.stats.listeners, 0);
  assert.equal(app.stats.changes, 0);
  assert.equal(warning.textContent, messages.themeWarning[0]);
  assert.equal(warning.hidden, false);
  app.system(false);
  for (const [i, locale] of [[1, 'zh-CN'], [2, 'zh-TW'], [0, 'en']]) {
    app.id('ui-lang').value = locale;
    await app.save();
    await app.emit('open-settings');
    assert.equal(app.locale(), locale);
    assert.equal(state.ui_lang, locale);
    assert.equal(warning.textContent, messages.themeWarning[i]);
    assert.equal(warning.hidden, false);
    assert.equal(hint.hidden, true);
    assert.equal(dark.checked, true);
    assert.equal(app.theme(), 'dark');
    assert.equal(app.storage.value, null);
  }
  app.storage.blocked = false;
  app.select('system');
  assert.equal(app.theme(), 'light');
  assert.equal(app.stats.listeners, 1);
  assert.equal(app.stats.writes, 1);
  assert.equal(app.storage.value, 'system');
  assert.equal(warning.hidden, true);
  assert.equal(hint.hidden, false);
});

test('a blocked storage getter recovers on a manual choice even without matchMedia', () => {
  let reads = 0, saved;
  const group = {}, hint = {}, warning = { hidden: true };
  const page = themeStartup({ stored: null });
  const { document } = page;
  document.getElementById = id => ({ 'ui-theme': group, 'theme-system': { checked: true },
    'theme-hint': hint, 'theme-warning': warning })[id];
  const window = {
    get localStorage() {
      if (++reads <= 2) throw Error('unavailable');
      return { setItem(key, value) { saved = [key, value]; } };
    },
  };
  vm.runInNewContext(read('lib/theme.js'), { document, window });
  page.ready();
  const select = value => group.onchange({ target: { value } });
  select('dark');
  assert.equal(document.documentElement.dataset.theme, 'dark');
  assert.equal(warning.hidden, false);
  select('system');
  assert.equal(document.documentElement.dataset.theme, 'light');
  assert.equal(warning.hidden, true);
  select('dark');
  assert.deepEqual(saved, ['glance-theme', 'dark']);
  assert.equal(reads, 3);
});

test('theme colors change together without per-word fades or mismatched control backgrounds', () => {
  const css = read('style.css');
  assert.match(css, /prefers-reduced-motion: reduce[^{]*\{[^}]*transition: none !important/);
  for (const selector of ['.source-view .w', '.pill', 'button.icon', '.fpill', 'textarea, input, select', '.hit', '.rv-grade']) {
    const rule = css.split(selector + ' {')[1].split('}')[0];
    assert.doesNotMatch(rule, /transition:[^;]*(?:\ball\b|background|color|box-shadow)/, selector);
    if (selector === '.pill') assert.match(rule, /transition: transform [^;]*opacity/);
  }
});

test('native radio group and storage errors stay localized and recover on the next change', async () => {
  const html = read('index.html').match(/<fieldset id="ui-theme"[\s\S]*?<\/fieldset>/)[0];
  assert.match(html, /<legend data-i18n="windowTheme">/);
  const radios = [...html.matchAll(/<label>\s*<input ([^>]+)>/g)].map(m => attrs(m[1]));
  assert.deepEqual(radios.map(r => [r.type, r.name, r.value]), ['system', 'light', 'dark']
    .map(mode => ['radio', 'ui_theme', mode]));
  assert.deepEqual(radios.map(r => r.id), ['theme-system', 'theme-light', 'theme-dark']);
  assert.match(html, /id="theme-system"[^>]* checked\s/);
  for (const [i, ui_lang] of ['en', 'zh-CN', 'zh-TW'].entries()) {
    const app = await openTheme({ state: { ui_lang } });
    await app.emit('open-settings');
    app.storage.blocked = true;
    app.select('dark');
    assert.equal(app.theme(), 'dark');
    assert.equal(app.storage.value, null);
    assert.equal(app.id('theme-hint').hidden, true);
    assert.equal(app.id('theme-warning').hidden, false);
    assert.equal(app.id('theme-warning').textContent, messages.themeWarning[i]);
    const labels = app.document.querySelectorAll('[data-i18n]');
    for (const key of ['windowTheme', 'themeHint', 'systemTheme', 'light', 'dark']) {
      assert.ok(labels.some(node => node.dataset.i18n === key && node.textContent === messages[key][i]));
    }
    app.storage.blocked = false;
    app.select('light');
    assert.equal(app.storage.value, 'light');
    assert.equal(app.id('theme-hint').hidden, false);
    assert.equal(app.id('theme-warning').hidden, true);
  }
});

test('switching does not save drafts, reset results, or change the weekly report palette', async () => {
  const state = { ui_lang: 'en', model: 'example', base_url: 'http://localhost:1234', temperature: 0.2 };
  const app = await openTheme({ state });
  const { id } = app;
  app.emit('glance', { id: 1, kind: 'source', mode: 'translate', text: 'Three words here' });
  const source = id('source-view'), word = source.children[0];
  assert.ok(word);
  await app.emit('open-settings');
  id('ui-lang').value = 'zh-TW';
  source.scrollTop = 41;
  const report = id('report-theme').textContent;
  app.select('dark');
  assert.equal(source.children[0], word);
  assert.equal(source.scrollTop, 41);
  assert.equal(id('ui-lang').value, 'zh-TW');
  assert.equal(app.locale(), 'en');
  assert.equal(id('report-theme').textContent, report);
  id('btn-cancel').click();
  await app.emit('open-settings');
  assert.equal(id('ui-lang').value, 'en');
  assert.equal(id('theme-dark').checked, true);
  assert.equal(app.theme(), 'dark');
  id('ui-lang').value = 'zh-CN';
  await app.save();
  assert.equal(app.locale(), 'zh-CN');
  assert.equal(app.theme(), 'dark');
  assert.equal(app.storage.value, 'dark');
  assert.equal(Object.hasOwn(state, 'ui_theme'), false);
});

// Blend the actual translucent CSS colors over black and white native material.
// This checks the foreground pairs at both gradient stops, without a WebView.
function color(value) {
  if (value.startsWith('#')) {
    const hex = value.length === 4 ? value.slice(1).replace(/./g, '$&$&') : value.slice(1);
    return hex.match(/../g).map(byte => parseInt(byte, 16));
  }
  return value.match(/^rgba\((.+)\)$/)[1].split(',').map(Number);
}

function blend([r, g, b, alpha = 1], base) {
  return [r, g, b].map((channel, i) => channel * alpha + base[i] * (1 - alpha));
}

function luminance(rgb) {
  const [r, g, b] = rgb.map(channel => channel / 255)
    .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

test('light and dark palettes keep text contrast on either native backdrop', t => {
  const css = read('style.css');
  assert.doesNotMatch(css, /prefers-color-scheme/);
  assert.match(css, /\.settings-actions\s*\{[^}]*background: var\(--footer\)/);
  assert.match(css, /input:focus \+ span \{ outline: 2px solid var\(--hot\)/);
  for (const mode of ['light', 'dark']) {
    const block = css.match(mode === 'light' ? /:root \{([^}]+)\}/ : /:root\[data-theme="dark"\] \{([^}]+)\}/)[1];
    assert.ok(block.includes('color-scheme: ' + mode));
    const values = Object.fromEntries([...block.matchAll(/--([\w-]+): ([^;]+);/g)].map(m => m.slice(1)));
    const get = name => color(values[name]);
    const stops = values.tint.match(/rgba\([^)]+\)/g);
    assert.equal(stops.length, 2);
    let worst = Infinity;
    function check(name, bg) {
      const a = luminance(blend(get(name), bg)), b = luminance(bg);
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      worst = Math.min(worst, ratio);
      assert.ok(ratio >= 4.5, [mode, name, bg, ratio].join(' '));
    }
    for (const backdrop of ['#000', '#fff']) {
      for (const stop of stops) {
        const shell = blend(color(stop), color(backdrop));
        for (const surface of ['field', 'chip', 'chip-2', 'footer', null]) {
          const bg = surface ? blend(get(surface), shell) : shell;
          for (const name of ['fg', 'fg-2', 'fg-3', 'hot', 'ok', 'danger']) check(name, bg);
        }
        check('hot', blend(get('hot-soft'), shell));
      }
    }
    check('on-ink', get('ink'));
    for (const bg of ['hot', 'ok']) check('on-accent', get(bg));
    const heat = ['heat-empty', 'heat-low', 'heat-mid', 'heat-goal', 'ok'];
    for (const [level, bg] of heat.entries()) {
      assert.ok(css.includes('.heat-' + level + ' { --heat: var(--' + bg + '); }'));
      check(level < 3 ? 'ink' : 'on-ink', get(bg));
      if (level) {
        const delta = luminance(get(bg)) - luminance(get(heat[level - 1]));
        assert.ok(mode === 'light' ? delta < 0 : delta > 0, mode + ' heatmap level ' + level);
      }
    }
    t.diagnostic(mode + ' min ' + worst.toFixed(2) + ':1');
  }
});
