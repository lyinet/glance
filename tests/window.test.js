const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');
const { locales } = require('../ui/lib/i18n.js');

function checkPin(button, pinned, locale = 0) {
  assert.equal(button.classList.contains('on'), pinned);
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
        is_pinned: () => pinned, set_pinned: args => calls.push(args.pinned),
      });
      const button = page.id('btn-pin');
      checkPin(button, pinned, index);
      assert.deepEqual(calls, []);
      await button.click();
      checkPin(button, !pinned, index);
      assert.deepEqual(calls, [!pinned]);
    }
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
  await button.click();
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

test('failed read or native change is retryable without a false pin indication', async () => {
  for (const [index, ui_lang] of locales.entries()) {
    let reads = 0;
    const changes = [];
    const page = await start('index', { ui_lang }, {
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
    is_pinned: () => true,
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
