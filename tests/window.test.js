const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush, read } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');
const { locales } = require('../ui/lib/i18n.js');

function checkPin(button, pinned, locale = 0) {
  assert.equal(button['aria-pressed'], String(pinned));
  assert.equal(button['aria-label'], messages.pin[locale]);
  assert.equal(button.title, messages[pinned ? 'unpinTip' : 'pinTip'][locale]);
}

function shortcut(page, repeat = false) {
  let handled = false;
  page.document.dispatchEvent({
    type: 'keydown', key: 'p', metaKey: true, repeat,
    preventDefault() { handled = true; },
  });
  return handled;
}

test('main starts at normal level, reloading reads the live pin in all three locales', async () => {
  const windows = require('../src-tauri/tauri.conf.json').app.windows;
  assert.equal(windows.find(w => w.label === 'main').alwaysOnTop, false);
  for (const [index, ui_lang] of locales.entries()) {
    for (const pinned of [false, true]) {
      const calls = [];
      const page = await start('index', { ui_lang }, {
        window_startup_status: () => {
          calls.push('startup');
          return { pinned, hotkey_errors: [] };
        },
        is_pinned: () => calls.push('pin'),
        hotkey_status: () => calls.push('hotkeys'),
        set_pinned: args => calls.push(args.pinned),
      });
      const button = page.id('btn-pin');
      checkPin(button, pinned, index);
      assert.deepEqual(calls, ['startup']);
      await button.click();
      checkPin(button, !pinned, index);
      assert.deepEqual(calls, ['startup', !pinned]);
    }
  }
});

test('pin starts disabled in HTML and stays locked until the startup read settles', async () => {
  assert.ok(/<button id="btn-pin"[^>]*\sdisabled(?=\s|>)/.test(read('index.html')));
  for (const [index, ui_lang] of locales.entries()) {
    let finish;
    const calls = [];
    const page = await start('index', { ui_lang }, {
      window_startup_status: () => new Promise(resolve => { finish = resolve; }),
      is_pinned: () => calls.push('read'),
      set_pinned: ({ pinned }) => calls.push(pinned),
    });
    const pin = page.id('btn-pin');
    assert.equal(pin.disabled, true);
    checkPin(pin, false, index);
    assert.equal(pin.click(), undefined);
    assert.equal(shortcut(page), true);
    assert.equal(shortcut(page, true), true);
    page.document.createElement('textarea').focus();
    assert.equal(shortcut(page), false);
    assert.deepEqual(calls, []);
    finish({ pinned: true, hotkey_errors: [] });
    await flush();
    assert.equal(pin.disabled, false);
    checkPin(pin, true, index);
    await pin.click();
    assert.deepEqual(calls, [false]);
    checkPin(pin, false, index);
  }
});

test('pin and shortcut fallbacks run independently, including partial startup responses', async () => {
  for (const response of [null, { pinned: true }, { pinned: 'false', hotkey_errors: ['shortcutFailed:1'] }]) {
    const reads = [];
    let finish;
    const page = await start('index', {}, {
      window_startup_status() {
        if (!response) throw Error('unavailable');
        return response;
      },
      is_pinned() {
        reads.push('pin');
        return new Promise(resolve => { finish = resolve; });
      },
      hotkey_status() {
        reads.push('hotkeys');
        return ['shortcutFailed:1'];
      },
      set_pinned() { reads.push('write'); },
    });
    const pin = page.id('btn-pin');
    assert.equal(page.id('onb-clipboard-menu').hidden, false);
    if (finish) {
      assert.equal(pin.disabled, true);
      await pin.click();
      assert.equal(shortcut(page), true);
      finish(true);
      await flush();
    }
    assert.deepEqual(reads, !response ? ['hotkeys', 'pin'] : response.hotkey_errors ? ['pin'] : ['hotkeys']);
    assert.equal(pin.disabled, false);
    checkPin(pin, true);
  }
});

test('pin appearance follows aria-pressed and only a confirmed change rewrites it', async () => {
  const styles = read('style.css');
  assert.match(styles, /#btn-pin\[aria-pressed="true"\]\s*\{/);
  assert.match(styles, /#btn-pin\[aria-pressed="true"\] svg\s*\{[^}]*fill:\s*currentColor/);
  let fail = true;
  const page = await start('index', {}, {
    set_pinned() { if (fail) throw Error('unavailable'); },
  });
  const pin = page.id('btn-pin');
  const writes = [];
  const set = pin.setAttribute.bind(pin);
  pin.setAttribute = (name, value) => {
    if (name === 'aria-pressed') writes.push(value);
    set(name, value);
  };
  await pin.click();
  checkPin(pin, false);
  assert.deepEqual(writes, []);
  fail = false;
  await pin.click();
  for (const index of [2, 1, 0]) {
    page.window.applyLanguage(locales[index]);
    checkPin(pin, true, index);
  }
  await pin.click();
  checkPin(pin, false);
  assert.deepEqual(writes, ['true', 'false']);
});

test('pin actions reuse both tooltips until the language changes', async () => {
  // Count main-window lookups separately from i18n.apply's document refresh.
  const page = await start('index', {}, {}, undefined, {
    'lib/i18n.js': read('lib/i18n.js') + `
      window.tipReads = [];
      const lookupTip = GlanceI18n.msg;
      GlanceI18n.msg = (key, values) => {
        if (key === 'pinTip' || key === 'unpinTip') tipReads.push(key);
        return lookupTip(key, values);
      };
    `,
  });
  const pin = page.id('btn-pin');
  assert.equal(page.window.tipReads.length, 0);
  for (const index of [0, 1, 2, 0]) {
    page.window.applyLanguage(locales[index]);
    checkPin(pin, false, index);
    for (const expected of [true, false, true, false]) {
      await pin.click();
      checkPin(pin, expected, index);
      assert.equal(pin.getAttribute('data-i18n-title'), expected ? 'unpinTip' : 'pinTip');
    }
    assert.deepEqual([...page.window.tipReads], ['unpinTip', 'pinTip']);
    page.window.tipReads.length = 0;
  }
});

test('pin waits for native confirmation and ignores overlapping clicks and key repeat', async () => {
  const requests = [];
  let finish;
  const page = await start('index', {}, {
    set_pinned: ({ pinned }) => new Promise(resolve => {
      requests.push(pinned);
      finish = resolve;
    }),
  });
  const button = page.id('btn-pin');
  assert.equal(shortcut(page), true);
  assert.equal(button.disabled, true);
  checkPin(button, false);
  // The harness forwards the handler's return value, even on a disabled button.
  assert.equal(button.click(), undefined);
  shortcut(page);
  assert.deepEqual(requests, [true]);
  finish();
  await flush();
  assert.equal(button.disabled, false);
  checkPin(button, true);
  assert.equal(shortcut(page, true), true);
  assert.deepEqual(requests, [true]);
  shortcut(page);
  assert.deepEqual(requests, [true, false]);
  finish();
  await flush();
  checkPin(button, false);
});

test('startup, retry and in-flight pin presses skip disabled and repeat reads while busy', async () => {
  const writes = [];
  let failRead, finishRead, finishWrite;
  const page = await start('index', {}, {
    window_startup_status: () => ({}),
    is_pinned: () => new Promise((resolve, reject) => {
      finishRead = resolve;
      failRead = reject;
    }),
    set_pinned: ({ pinned }) => new Promise(resolve => {
      writes.push(pinned);
      finishWrite = resolve;
    }),
  });
  const button = page.id('btn-pin');
  let disabled = button.disabled, disabledReads = 0, repeatReads = 0;
  const changes = [];
  Object.defineProperty(button, 'disabled', {
    get() { disabledReads++; return disabled; },
    set(value) { changes.push(value); disabled = value; },
  });
  function press(repeat) {
    let handled = false;
    page.document.dispatchEvent({
      type: 'keydown', key: 'P', ctrlKey: true,
      get repeat() { repeatReads++; return repeat; },
      preventDefault() { handled = true; },
    });
    assert.equal(handled, true);
  }
  function checkBusy() {
    assert.equal(disabled, true);
    const before = repeatReads;
    press(false);
    press(true);
    assert.equal(button.click(), undefined);
    assert.equal(repeatReads, before);
    assert.equal(disabledReads, 0);
  }
  checkBusy();
  failRead(Error('unavailable'));
  await flush();
  press(false); // The retry must lock before the extra read, not just before the write.
  assert.equal(repeatReads, 1);
  checkBusy();
  assert.deepEqual(writes, []);
  finishRead(true);
  await flush();
  checkPin(button, true);
  checkBusy();
  assert.deepEqual(writes, [false]);
  finishWrite();
  await flush();
  checkPin(button, false);
  press(true);
  assert.equal(repeatReads, 2);
  assert.equal(disabledReads, 0);
  assert.deepEqual(changes, [false, true, false]);
  assert.deepEqual(writes, [false]);
});

test('only a plain Command or Control P outside editable controls can toggle the pin', async () => {
  const changes = [];
  const page = await start('index', {}, { set_pinned: ({ pinned }) => changes.push(pinned) });
  const button = page.id('btn-pin');
  assert.equal(page.keydown('p'), false);
  for (const flags of [
    { altKey: true }, { shiftKey: true }, { ctrlKey: true },
    { isComposing: true }, { keyCode: 229 },
  ]) {
    assert.equal(page.keydown('p', { metaKey: true, ...flags }), false);
  }
  page.keydown('p', { metaKey: true, defaultPrevented: true });
  for (const tag of ['input', 'textarea', 'select']) {
    page.document.createElement(tag).focus();
    assert.equal(page.keydown('p', { ctrlKey: true }), false);
    assert.equal(page.keydown('P', { metaKey: true }), false);
  }
  button.focus();
  assert.equal(page.keydown('P', { ctrlKey: true, repeat: true }), true);
  assert.deepEqual(changes, []);
  assert.equal(page.keydown('P', { ctrlKey: true }), true);
  await flush();
  checkPin(button, true);
  page.document.createElement('body').focus();
  assert.equal(page.keydown('p', { metaKey: true }), true);
  await flush();
  checkPin(button, false);
  assert.deepEqual(changes, [true, false]);
});

test('shifted pin chords pass through without reading focus, plain chords check it once per event', async () => {
  const changes = [];
  const page = await start('index', {}, { set_pinned: ({ pinned }) => changes.push(pinned) });
  const editor = page.document.createElement('input');
  const button = page.id('btn-close');
  let active = button, reads = 0;
  Object.defineProperty(page.document, 'activeElement', {
    get() { reads++; return active; },
  });
  // Dispatch directly so only the document listener reads focus.
  for (const modifier of ['metaKey', 'ctrlKey']) {
    for (const key of ['p', 'P']) {
      page.document.dispatchEvent({
        type: 'keydown', key, [modifier]: true, shiftKey: true,
        preventDefault() { assert.fail('unexpected pin shortcut'); },
      });
    }
  }
  assert.equal(reads, 0);
  assert.deepEqual(changes, []);
  active = editor;
  assert.equal(shortcut(page), false);
  assert.equal(reads, 1);
  active = button;
  assert.equal(shortcut(page), true);
  assert.equal(reads, 2);
  await flush();
  assert.deepEqual(changes, [true]);
});

test('pin presses and repeats read each modifier once and skip the body tag lookup in both views', async () => {
  const writes = [];
  const page = await start('index', {}, { set_pinned: ({ pinned }) => writes.push(pinned) });
  const doc = page.document;
  let tags = 0;
  Object.defineProperty(doc.body, 'tagName', { get() { tags++; return 'BODY'; } });
  for (const view of ['main', 'settings']) {
    if (view === 'settings') page.window.showView(view);
    for (const command of [true, false]) {
      const key = command ? 'p' : 'P';
      doc.activeElement = doc.body;
      const before = writes.length;
      for (const repeat of [false, true]) {
        const reads = { meta: 0, ctrl: 0, shift: 0 };
        let handled = false;
        doc.dispatchEvent({
          type: 'keydown', key, repeat,
          get metaKey() { reads.meta++; return command; },
          get ctrlKey() { reads.ctrl++; return !command; },
          get shiftKey() { reads.shift++; return false; },
          preventDefault() { handled = true; },
        });
        assert.equal(handled, true);
        assert.deepEqual(reads, { meta: 1, ctrl: 1, shift: 1 });
        assert.equal(tags, 0);
        // Let the first write settle so a disabled button cannot mask a repeat.
        await flush();
        assert.equal(page.id('btn-pin').disabled, false);
        assert.equal(writes.length, before + 1);
      }
      doc.createElement('input').focus();
      for (const repeat of [false, true]) {
        assert.equal(page.keydown(key, { metaKey: command, ctrlKey: !command, repeat }), false);
      }
    }
  }
  assert.deepEqual(writes, [true, false, true, false]);
});

test('pin shortcuts check live editor tags directly and still accept mixed case', async () => {
  const writes = [];
  const page = await start('index', {}, { set_pinned: ({ pinned }) => writes.push(pinned) });
  const doc = page.document;
  const tags = page.window.GlanceHelpers.EDITABLE_TAGS;
  const lookups = [];
  tags.includes = function (tag) {
    lookups.push(tag);
    return Array.prototype.includes.call(this, tag);
  };
  let active, focusReads = 0, tagReads = 0;
  Object.defineProperty(doc, 'activeElement', { get() { focusReads++; return active; } });
  for (const command of [true, false]) {
    for (const tag of ['BUTTON', 'INPUT', 'TEXTAREA', 'SELECT', 'BUTTON']) {
      active = { get tagName() { tagReads++; return tag; } };
      const before = focusReads;
      let handled = false;
      doc.dispatchEvent({
        type: 'keydown', key: command ? 'p' : 'P', metaKey: command, ctrlKey: !command,
        repeat: tag === 'BUTTON',
        preventDefault() { handled = true; },
      });
      assert.equal(handled, tag === 'BUTTON');
      assert.equal(focusReads, before + 1);
      assert.equal(tagReads, focusReads);
    }
  }
  assert.deepEqual(lookups, []);
  active = { tagName: 'TextArea' };
  assert.equal(shortcut(page), false);
  assert.deepEqual(lookups, ['TEXTAREA']);
  assert.deepEqual(writes, []);
});

test('pin shortcuts skip the translation region tag but still follow focus into the editor', async () => {
  const writes = [];
  const page = await start('index', {}, { set_pinned: ({ pinned }) => writes.push(pinned) });
  const translation = page.id('translation');
  const editor = page.id('source');
  assert.equal(translation.tagName, 'DIV');
  let tagReads = 0;
  Object.defineProperty(translation, 'tagName', { get() { tagReads++; return 'DIV'; } });
  for (const flags of [{ metaKey: true }, { ctrlKey: true }]) {
    translation.focus();
    assert.equal(page.keydown('p', { ...flags, repeat: true }), true);
    assert.equal(page.keydown('p', flags), true);
    assert.equal(page.keydown('p', flags), true); // Still waiting for confirmation.
    editor.focus();
    assert.equal(page.keydown('p', flags), false);
    await flush();
    assert.equal(page.keydown('p', flags), false);
  }
  assert.deepEqual(writes, [true, false]);
  assert.equal(tagReads, 0);
});

test('pin shortcuts skip editor list searches on focused divs and defer to the next editor', async () => {
  const writes = [];
  const page = await start('index', {}, { set_pinned: ({ pinned }) => writes.push(pinned) });
  page.emit('glance', { kind: 'source', mode: 'translate', id: 1, text: '文字' });
  const source = page.id('source-view');
  assert.equal(source.tabIndex, 0);
  let sourceReads = 0;
  Object.defineProperty(source, 'tagName', { get() { sourceReads++; return 'DIV'; } });
  const tags = page.window.GlanceHelpers.EDITABLE_TAGS;
  const lookups = [];
  tags.includes = function (tag) {
    lookups.push(tag);
    return Array.prototype.includes.call(this, tag);
  };
  for (const flags of [{ metaKey: true }, { ctrlKey: true }]) {
    source.focus();
    assert.equal(page.keydown('p', { ...flags, repeat: true }), true);
    assert.equal(page.keydown('p', flags), true);
    page.id('rv-answer').focus();
    assert.equal(page.keydown('P', flags), true);
    page.id('source').focus();
    assert.equal(page.keydown('p', flags), false);
    await flush();
    assert.equal(page.keydown('p', flags), false);
  }
  assert.deepEqual(writes, [true, false]);
  assert.deepEqual(lookups, []);
  assert.equal(sourceReads, 0);
});

test('pin shortcuts follow focus between a toolbar button and editors during a pending change', async () => {
  const writes = [];
  let finish;
  const page = await start('index', {}, {
    set_pinned: ({ pinned }) => new Promise(resolve => {
      writes.push(pinned);
      finish = resolve;
    }),
  });
  const pin = page.id('btn-pin');
  const other = page.id('btn-close');
  other.focus();
  assert.equal(shortcut(page, true), true);
  assert.deepEqual(writes, []);
  assert.equal(shortcut(page), true);
  for (const tag of ['input', 'textarea', 'select']) {
    page.document.createElement(tag).focus();
    assert.equal(shortcut(page), false);
    assert.equal(shortcut(page, true), false);
    other.focus();
    assert.equal(shortcut(page), true);
    assert.equal(shortcut(page, true), true);
  }
  assert.equal(pin.disabled, true);
  checkPin(pin, false);
  assert.deepEqual(writes, [true]);
  finish();
  await flush();
  checkPin(pin, true);
  assert.equal(pin.disabled, false);
  assert.equal(page.document.activeElement, other);
  assert.equal(page.keydown('P', { ctrlKey: true }), true);
  assert.deepEqual(writes, [true, false]);
  finish();
  await flush();
  checkPin(pin, false);
});

test('a pending pin follows language changes and stays retryable after rejection', async () => {
  const writes = [];
  let finish, fail;
  const page = await start('index', {}, {
    set_pinned: ({ pinned }) => new Promise((resolve, reject) => {
      writes.push(pinned);
      finish = resolve;
      fail = reject;
    }),
  });
  const pin = page.id('btn-pin');
  const status = page.id('status');
  const click = pin.click();
  page.window.applyLanguage('zh-CN');
  checkPin(pin, false, 1);
  for (let i = 0; i < 8; i++) assert.equal(shortcut(page, i % 2 === 0), true);
  assert.deepEqual(writes, [true]);
  finish();
  await click;
  checkPin(pin, true, 1);
  assert.equal(shortcut(page), true);
  page.window.applyLanguage('zh-TW');
  checkPin(pin, true, 2);
  fail(Error('unavailable'));
  await flush();
  checkPin(pin, true, 2);
  assert.equal(pin.disabled, false);
  assert.equal(status.textContent, messages.pinFailed[2]);
  const retry = pin.click();
  page.window.applyLanguage('en');
  checkPin(pin, true);
  finish();
  await retry;
  checkPin(pin, false);
  assert.equal(status.textContent, '');
  assert.deepEqual(writes, [true, false, false]);
});

test('failed read or native change is retryable without a false pin indication', async () => {
  for (const [index, ui_lang] of locales.entries()) {
    let reads = 0;
    const changes = [];
    const page = await start('index', { ui_lang }, {
      window_startup_status() { throw new Error('unavailable'); },
      is_pinned() {
        if (!reads++) throw new Error('unavailable');
        return true;
      },
      set_pinned({ pinned }) {
        changes.push(pinned);
        if (changes.length === 1) throw new Error('unavailable');
      },
    });
    const button = page.id('btn-pin');
    const status = page.id('status');
    assert.equal(status.textContent, messages.pinFailed[index]);
    await button.click();
    checkPin(button, true, index);
    assert.equal(status.textContent, messages.pinFailed[index]);
    await button.click();
    checkPin(button, false, index);
    assert.equal(status.textContent, '');
    assert.deepEqual(changes, [false, false]);
    assert.equal(reads, 2);
  }
});

test('the pin does not override explicit close, Escape or typing in an input', async () => {
  const calls = [];
  const page = await start('index', {}, {
    window_startup_status: () => ({ pinned: true, hotkey_errors: [] }),
    set_pinned: () => calls.push('set'),
    hide_window: () => calls.push('hide'),
  });
  page.document.activeElement = page.form.elements.hide_on_blur;
  assert.equal(shortcut(page), false);
  page.document.activeElement = null;
  page.keydown('Escape');
  await page.id('btn-close').click();
  assert.deepEqual(calls, ['hide', 'hide']);
  checkPin(page.id('btn-pin'), true);
});

test('saving the blur preference or changing languages preserves the session pin', async () => {
  const profile = {
    id: 'default', name: 'Default profile', model: 'example',
    base_url: 'http://localhost:1234', temperature: 0.2,
  };
  const config = {
    ...profile, profiles: [profile], active_profile_id: profile.id, translation_style: 'balanced',
    target_lang: 'ja', ocr_languages: ['en-US'], lens_interval_ms: 800, hide_on_blur: true,
    hotkey_capture: 'CommandOrControl+Shift+1', history_limit: 200,
  };
  const changes = [];
  const page = await start('index', config, { set_pinned: args => changes.push(args.pinned) });
  await page.id('btn-pin').click();
  for (const index of [1, 2, 0]) {
    await page.emit('open-settings');
    const checkbox = page.form.elements.hide_on_blur;
    assert.equal(checkbox.checked, config.hide_on_blur);
    const next = !config.hide_on_blur;
    checkbox.checked = next;
    page.id('ui-lang').value = locales[index];
    await page.save();
    assert.equal(config.hide_on_blur, next);
    assert.equal(Object.hasOwn(config, 'pinned'), false);
    checkPin(page.id('btn-pin'), true, index);
  }
  assert.deepEqual(changes, [true]);
  const restart = await start('index', config);
  checkPin(restart.id('btn-pin'), false);
  await restart.emit('open-settings');
  assert.equal(restart.form.elements.hide_on_blur.checked, false);
});

function focus(page) {
  page.window.dispatchEvent({ type: 'focus' });
  return flush();
}

function showSource(page) {
  page.emit('glance', { kind: 'source', mode: 'translate', id: 1, text: 'Rivers flow.' });
  return page.id('source-view').children;
}

test('refocus reuses unchanged highlights and badge but checks permission and due time', async () => {
  for (const ui_lang of locales) {
    const revisions = [];
    let checks = 0, snapshot = { revision: 0, words: ['river'], due: 1 };
    const page = await start('index', { ui_lang }, {
      check_screen_permission() { checks++; return true; },
      window_focus_snapshot({ revision }) { revisions.push(revision); return snapshot; },
    });
    const [river, flow] = showSource(page);
    const badge = page.id('due-badge');
    assert.equal(river.className, 'w known');
    assert.equal(badge.textContent, '1');
    let writes = 0;
    const descriptor = Object.getOwnPropertyDescriptor(badge, 'textContent');
    Object.defineProperty(badge, 'textContent', {
      ...descriptor, set(value) { writes++; descriptor.set.call(this, value); },
    });
    const initial = checks;
    snapshot = { revision: 0, due: 1 };
    await focus(page);
    assert.equal(writes, 0);
    snapshot = { revision: 0, due: 100 };
    await focus(page);
    assert.equal(badge.textContent, '99+');
    assert.equal(river.className, 'w known');
    snapshot = { revision: 1, words: ['flow'], due: 1 };
    await focus(page);
    assert.equal(river.className, 'w');
    assert.equal(flow.className, 'w known');
    snapshot = { revision: 2, words: [], due: 0 };
    await focus(page);
    assert.equal(flow.className, 'w');
    assert.equal(badge.hidden, true);
    assert.equal(writes, 3);
    assert.equal(checks, initial + 4);
    assert.deepEqual(revisions, [null, 0, 0, 0, 1]);
  }
});

test('late focus responses cannot undo another focus or a fresher review event', async () => {
  const pending = [];
  const page = await start('index', {}, {
    window_focus_snapshot: () => new Promise(resolve => pending.push(resolve)),
  });
  const [river, flow] = showSource(page);
  await focus(page);
  page.emit('review-count', 7);
  pending[1]({ revision: 2, words: ['flow'], due: 2 });
  await flush();
  pending[0]({ revision: 1, words: ['river'], due: 1 });
  await flush();
  assert.equal(river.className, 'w');
  assert.equal(flow.className, 'w known');
  assert.equal(page.id('due-badge').textContent, '7');
});

test('collecting during initial focus keeps the new word and fetches the rest of the book', async () => {
  const pending = [];
  const page = await start('index', {}, {
    window_focus_snapshot: () => new Promise(resolve => pending.push(resolve)),
  });
  const [river, flow] = showSource(page);
  page.emit('glance', { kind: 'collected', id: 1, word: 'flow', encounters: 1 });
  pending[0]({ revision: 1, words: ['river'], due: 2 });
  await flush();
  assert.equal(flow.className, 'w known');
  assert.equal(pending.length, 2);
  pending[1]({ revision: 2, words: ['river', 'flow'], due: 3 });
  await flush();
  assert.equal(river.className, 'w known');
  assert.equal(flow.className, 'w known');
  assert.equal(page.id('due-badge').textContent, '3');
});

test('failed focus keeps the last snapshot and retries with its revision', async () => {
  const revisions = [];
  const page = await start('index', {}, {
    window_focus_snapshot({ revision }) {
      revisions.push(revision);
      if (revisions.length === 2) throw new Error('unavailable');
      return revision === null ? { revision: 4, words: ['river'], due: 3 }
        : { revision: 5, words: [], due: 0 };
    },
  });
  const [river] = showSource(page);
  await focus(page);
  assert.equal(river.className, 'w known');
  assert.equal(page.id('due-badge').textContent, '3');
  await focus(page);
  assert.equal(river.className, 'w');
  assert.equal(page.id('due-badge').hidden, true);
  assert.deepEqual(revisions, [null, 4, 4]);
});
