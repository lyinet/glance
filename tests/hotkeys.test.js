const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('../ui/lib/helpers.js');
const messages = require('../ui/lib/messages.js');
const { start, flush } = require('./ui-harness.js');

const defaults = [1, 2, 3].map(n => 'CommandOrControl+Shift+' + n);
function settings(ui_lang = 'en') {
  const profile = { id: 'default', name: 'Default profile', model: 'demo', base_url: 'http://localhost:1234', temperature: 0.2 };
  return { ...profile, profiles: [profile], active_profile_id: profile.id, ui_lang,
    hotkey_capture: defaults[0], hotkey_clipboard: defaults[1], hotkey_lens: defaults[2],
    target_lang: 'ja', ocr_languages: ['auto'], translation_style: 'balanced', history_limit: 200 };
}
async function open(state = settings(), handlers) {
  const page = await start('index', state, handlers);
  await page.emit('open-settings');
  return page;
}
function press(page, key, code, flags = {}) {
  let prevented = false;
  page.document.dispatchEvent({ type: 'keydown', key, code, ...flags, preventDefault() { prevented = true; } });
  return prevented;
}
function edit(field, value) {
  field.value = value;
  field.oninput();
}

test('shortcut aliases, physical codes and distinct Mac modifiers', () => {
  for (const key of ['shift + Cmd + Digit1', 'super+Shift+1', 'CmdOrCtrl+SHIFT+1', 'Meta+shift+1']) {
    assert.equal(H.normalizeHotkey(key), defaults[0]);
  }
  assert.equal(H.normalizeHotkey('Option+Control+Keyk'), 'Control+Alt+K');
  assert.equal(H.normalizeHotkey('ctrl+up'), H.normalizeHotkey('control+ArrowUp'));
  assert.notEqual(H.normalizeHotkey('Ctrl+1'), H.normalizeHotkey('Cmd+1'));
  assert.deepEqual(H.hotkeyGlyphs('Shift+Command+Digit1'), ['⇧', '⌘', '1']);
  for (const bad of ['Cmd+Cmd+1', 'Meta+Super+A', 'Ctrl+Shift', 'Shift+K', 'B', 'Mod+S', 'Alt+NotAKey',
    'A+Ctrl', 'Alt+F25', 'Cmd+Space+1', 'Alt+__proto__', 'Cmd+constructor']) assert.equal(H.isValidHotkey(bad), false, bad);
  for (const good of ['F8', 'Shift+F1', 'Alt+Space', 'Control+Numpad1', 'Cmd+Shift+KeyA']) assert.ok(H.isValidHotkey(good), good);
});

test('all three duplicates are marked, empty slots and default modified view keys work', () => {
  assert.ok(H.hotkeyIssues(['Cmd+Shift+1', defaults[0], 'shift+cmd+digit1']).every(Boolean));
  assert.deepEqual(H.hotkeyIssues([' ', '', 'Alt+Space']), ['', '', '']);
  assert.deepEqual(H.hotkeyIssues(defaults), ['', '', '']);
  for (const value of ['Cmd+P', 'Control+KeyR', 'CmdOrCtrl+Q', 'Cmd+,', 'Cmd+4', 'Ctrl+Return']) {
    assert.ok(H.hotkeyIssues([value])[0], value);
  }
});

test('typing and recording agree for all 16 modifier combinations and physical key families', () => {
  const names = ['CommandOrControl', 'Control', 'Alt', 'Shift'];
  const aliases = ['super', 'ctrl', 'option', 'shift'];
  for (let mask = 0; mask < 16; mask++) {
    const enabled = (_, i) => mask & (1 << i);
    const flags = { metaKey: !!(mask & 1), ctrlKey: !!(mask & 2), altKey: !!(mask & 4), shiftKey: !!(mask & 8) };
    for (const [code, key, standalone] of [
      ['KeyK', 'K'], ['Digit0', '0'], ['Numpad2', 'Numpad2'], ['Comma', 'Comma'], ['ArrowLeft', 'ArrowLeft'],
      ['F24', 'F24', true], ['AudioVolumeDown', 'AudioVolumeDown', true], ['MediaTrackNext', 'MediaTrackNext', true],
    ]) {
      const expected = (mask & 7) || standalone ? [...names.filter(enabled), key].join('+') : '';
      const typed = [...aliases.filter(enabled).reverse(), code].join(' + ');
      assert.equal(H.normalizeHotkey('  ' + typed + '  '), expected, typed);
      assert.equal(H.recordedHotkey({ ...flags, code, key: '?' }), expected, typed);
    }
  }
  assert.equal(H.recordedHotkey({ key: '/', altKey: true }), 'Alt+Slash');
  for (const invalid of ['+Q', 'Cmd++A', 'Shift + ', 'Alt+Ctrl+Option+K', 'Cmd+Ctrl+Alt+Shift+Meta+K']) {
    assert.equal(H.normalizeHotkey(invalid), '');
  }
});

test('a prior inspection cannot override later validation or hold on to an old conflict', () => {
  const first = H.inspectHotkeys(['Alt+K', 'Option+KeyK', 'Alt+F1']);
  assert.ok(first.issues[0] && first.issues[1]);
  first.keys[1] = 'Shift+K';
  first.issues[2] = 'changed';
  const second = H.inspectHotkeys(['Alt+K', 'Shift+K', 'Alt+F1']);
  assert.deepEqual(second.keys, ['Alt+K', '', 'Alt+F1']);
  assert.deepEqual(second.issues.map(Boolean), [false, true, false]);
  assert.deepEqual(H.hotkeyIssues(['Alt+K', '', 'Alt+F1']), ['', '', '']);
  for (const code of ['F0', 'F01', 'F25', 'Digit10', 'Numpad10', 'KeyAA', 'Key0']) {
    assert.equal(H.normalizeHotkey('Alt+' + code), '');
  }
});

test('three-way conflicts follow language changes and recompute after edits', async () => {
  const { window } = await open();
  const input = ['Cmd+P', 'super+KeyP', 'meta+p'];
  for (const index of [0, 1, 2, 0]) {
    window.GlanceI18n.apply(['en', 'zh-CN', 'zh-TW'][index], null);
    const { keys, issues } = window.GlanceHelpers.inspectHotkeys(input);
    assert.deepEqual([...keys], Array(3).fill('CommandOrControl+P'));
    assert.deepEqual([...issues], ['lens', 'capture', 'capture'].map(action =>
      messages.hotkeyConflict[index].replace('{action}', messages[action][index])));
    issues[0] = 'changed';
    assert.deepEqual([...window.GlanceHelpers.hotkeyIssues(['Cmd+P', '', 'shift+k'])],
      [messages.hotkeyReserved[index], '', messages.hotkeyInvalid[index]]);
  }
});

test('a valid edit keeps unchanged labels, alerts and ARIA attributes intact', async () => {
  let saved;
  const page = await open(settings(), { save_config: ({ config }) => { saved = config; } });
  const writes = [];
  for (const name of ['capture', 'clipboard', 'lens']) {
    const button = page.id('hotkey-' + name + '-record');
    const alert = page.id('hotkey-' + name + '-error');
    for (const node of [button, alert]) {
      const prop = Object.getOwnPropertyDescriptor(node, 'textContent');
      Object.defineProperty(node, 'textContent', {
        ...prop, set(value) { writes.push(name + '.text'); prop.set.call(this, value); },
      });
    }
    for (const node of [button, page.form.elements['hotkey_' + name]]) {
      const set = node.setAttribute;
      node.setAttribute = function (attr, value) { writes.push(name + '.' + attr); set.call(this, attr, value); };
    }
  }
  const fields = page.form.elements;
  edit(fields.hotkey_capture, ' shift + option + KeyK ');
  edit(fields.hotkey_clipboard, '  ');
  edit(fields.hotkey_lens, 'ctrl+Return');
  assert.deepEqual(writes, ['lens.aria-invalid', 'lens.text']);
  edit(fields.hotkey_lens, 'ctrl + F10');
  await page.save();
  assert.deepEqual([saved.hotkey_capture, saved.hotkey_clipboard, saved.hotkey_lens], ['Alt+Shift+K', '', 'Control+F10']);
});

test('live conflicts identify the other action, block IPC and recover in all languages', async () => {
  for (const [index, lang] of ['en', 'zh-CN', 'zh-TW'].entries()) {
    const state = settings(lang);
    let saves = 0;
    const page = await open(state, { save_config: () => { saves++; } });
    const { hotkey_clipboard: clip, hotkey_capture: capture } = page.form.elements;
    edit(clip, 'shift+Cmd+Digit1');
    assert.equal(clip['aria-invalid'], 'true');
    assert.equal(capture['aria-invalid'], 'true');
    assert.ok(page.id('hotkey-clipboard-error').textContent.includes(messages.capture[index]));
    await page.save();
    assert.equal(saves, 0);
    edit(clip, 'Cmd+Q');
    assert.equal(page.id('hotkey-clipboard-error').textContent, messages.hotkeyReserved[index]);
    await page.save();
    assert.equal(saves, 0);
    edit(clip, 'Option+KeyJ');
    assert.equal(capture['aria-invalid'], 'false');
    assert.equal(page.id('hotkey-clipboard-error').textContent, '');
    await page.save();
    assert.equal(saves, 1);
  }
});

test('recording uses physical keys, isolates app commands and cancels without changing drafts', async () => {
  const state = settings();
  let pins = 0;
  const recording = [];
  const page = await open(state, {
    set_pinned: () => { pins++; },
    set_hotkey_recording: ({ active }) => recording.push(active),
  });
  const field = page.form.elements.hotkey_capture;
  const button = page.id('hotkey-capture-record');
  button.click();
  assert.equal(press(page, 'Meta', 'MetaLeft', { metaKey: true }), true);
  press(page, 'p', 'KeyP', { metaKey: true, repeat: true });
  press(page, 'Process', 'KeyP', { isComposing: true });
  assert.equal(field.value, defaults[0]);
  press(page, 'Escape', 'Escape');
  assert.equal(page.id('view-settings').hidden, false);
  assert.equal(field.value, defaults[0]);
  button.click();
  press(page, 'p', 'KeyP', { metaKey: true });
  assert.equal(pins, 0);
  assert.equal(field['aria-invalid'], 'true');
  button.click();
  press(page, '!', 'Digit9', { shiftKey: true, metaKey: true });
  assert.equal(field.value, 'CommandOrControl+Shift+9');
  assert.equal(field['aria-invalid'], 'false');
  assert.equal(button['aria-pressed'], 'false');
  button.click();
  page.window.dispatchEvent({ type: 'blur' });
  assert.equal(button['aria-pressed'], 'false');
  assert.deepEqual(recording, [true, false, true, false, true, false, true, false]);
  assert.equal(state.hotkey_capture, defaults[0]);
  await page.save();
  assert.equal(state.hotkey_capture, field.value);
  assert.equal(page.id('onb-hotkey').textContent, '⌘⇧9');
});

test('clear, defaults, Cancel and reload agree with the saved shortcuts and tooltips', async () => {
  const state = settings();
  const page = await open(state);
  for (const name of ['capture', 'clipboard', 'lens']) page.id('hotkey-' + name + '-clear').click();
  await page.save();
  assert.equal(state.hotkey_lens, '');
  assert.equal(state.hotkey_capture, '');
  assert.equal(page.id('onb-capture-keys').hidden, true);
  assert.equal(page.id('btn-lens').title, messages.lens[0]);
  const reload = await open(state);
  assert.equal(reload.id('onb-hotkey').textContent, '');
  reload.id('hotkey-defaults').click();
  assert.equal(reload.form.elements.hotkey_lens.value, defaults[2]);
  reload.id('btn-cancel').click();
  await reload.emit('open-settings');
  assert.equal(reload.form.elements.hotkey_lens.value, '');
  reload.id('hotkey-defaults').click();
  await reload.save();
  assert.equal(state.hotkey_clipboard, defaults[1]);
  assert.equal(reload.id('onb-capture-keys').hidden, false);
  assert.ok(reload.id('btn-lens').title.endsWith('⌘⇧3'));
});

test('reopening settings and saving a single edit reuse all five rows of keycaps', async () => {
  const page = await open();
  const rows = ['onb-hotkey', 'empty-capture', 'onb-clipboard-keys', 'empty-clipboard', 'empty-lens'].map(page.id);
  const before = rows.map(node => [...node.children]);
  const writes = [];
  for (const key of before.flat()) {
    const prop = Object.getOwnPropertyDescriptor(key, 'textContent');
    Object.defineProperty(key, 'textContent', {
      ...prop, set(value) { writes.push(value); prop.set.call(this, value); },
    });
  }
  await page.emit('open-settings');
  edit(page.form.elements.hotkey_clipboard, 'Cmd+Shift+7');
  assert.equal(rows[2].textContent, '⌘⇧2');
  await page.save();
  assert.deepEqual(rows.map(node => node.textContent), ['⌘⇧1', '⌘⇧1', '⌘⇧7', '⌘⇧7', '⌘⇧3']);
  rows.forEach((row, i) => before[i].forEach((key, j) => assert.ok(row.children[j] === key)));
  assert.deepEqual(writes, ['7', '7']);
});

test('localized speech and lens hints refresh even when all keycaps stay the same', async () => {
  const page = await open({ ...settings(), hotkey_capture: 'CommandOrControl+Shift+S', hotkey_lens: 'Alt+F12' });
  const lens = page.id('empty-lens').firstElementChild;
  const speech = page.id('btn-speak-translation');
  for (const [lang, column] of [['zh-CN', 1], ['zh-TW', 2], ['en', 0]]) {
    page.form.elements.ui_lang.value = lang;
    await page.save();
    assert.equal(page.locale(), lang);
    assert.equal(page.id('btn-lens').title, messages.lens[column] + ' ⌥F12');
    assert.equal(speech['aria-keyshortcuts'], '');
    assert.equal(speech.title, messages.speakTranslationLabel[column]);
    assert.ok(page.id('empty-lens').firstElementChild === lens);
    await page.emit('open-settings');
  }
  edit(page.form.elements.hotkey_capture, 'Ctrl+Shift+S');
  await page.save();
  assert.equal(speech['aria-keyshortcuts'], 'Meta+Shift+S');
  assert.equal(speech.title, messages.speakTranslationTip[0]);
});

test('shortening, clearing and restoring a binding updates both guides and the menu fallback', async () => {
  const page = await open();
  const first = page.id('empty-capture').firstElementChild;
  for (const [raw, text] of [['F9', 'F9'], ['Ctrl+Alt+Shift+Numpad2', '⌃⌥⇧Numpad2'], ['', ''], ['Alt+Up', '⌥↑']]) {
    edit(page.form.elements.hotkey_capture, raw);
    await page.save();
    for (const name of ['onb-hotkey', 'empty-capture']) {
      assert.equal(page.id(name).textContent, text);
      assert.equal(page.id(name).hidden, !raw);
    }
    if (raw === 'F9') assert.ok(page.id('empty-capture').firstElementChild === first);
    for (const name of ['onb-capture-keys', 'empty-select']) assert.equal(page.id(name).hidden, !raw);
    for (const name of ['onb-capture-menu', 'empty-menu']) assert.equal(page.id(name).hidden, !!raw);
    await page.emit('open-settings');
  }
});

test('a save supersedes late hotkey errors without discarding the live window pin', async () => {
  let finish;
  const page = await open(settings(), {
    window_startup_status: () => new Promise(resolve => { finish = resolve; }),
  });
  const pin = page.id('btn-pin');
  assert.equal(pin.disabled, true);
  page.id('ui-lang').value = 'zh-TW';
  await page.save();
  finish({ pinned: true, hotkey_errors: ['shortcutFailed:1'] });
  await flush();
  assert.equal(pin.disabled, false);
  assert.equal(pin['aria-pressed'], 'true');
  assert.equal(pin.title, messages.unpinTip[2]);
  assert.equal(page.id('empty-clipboard').textContent, '⌘⇧2');
  assert.equal(page.id('onb-clipboard-menu').hidden, true);
});

test('a save retires missing startup hotkeys but still recovers the live pin', async () => {
  for (const response of [{ pinned: true }, null]) {
    let finish, confirm;
    const reads = [];
    const page = await open(settings(), {
      window_startup_status: () => new Promise((resolve, reject) => {
        finish = () => response ? resolve(response) : reject(Error('unavailable'));
      }),
      hotkey_status() { reads.push('hotkeys'); return ['shortcutFailed:1']; },
      is_pinned() {
        reads.push('pin');
        return new Promise(resolve => { confirm = resolve; });
      },
    });
    const pin = page.id('btn-pin');
    page.id('ui-lang').value = 'zh-CN';
    await page.save();
    finish();
    await flush();
    assert.deepEqual(reads, response ? [] : ['pin']);
    if (!response) {
      assert.equal(pin.disabled, true);
      confirm(true);
      await flush();
    }
    assert.equal(pin.disabled, false);
    assert.equal(pin['aria-pressed'], 'true');
    assert.equal(pin.title, messages.unpinTip[1]);
    assert.equal(page.id('onb-clipboard-menu').hidden, true);
  }
});

test('a hotkey fallback already in flight cannot undo a later save or hold up the pin', async () => {
  let finish;
  const page = await open(settings(), {
    window_startup_status: () => ({ pinned: true }),
    hotkey_status: () => new Promise(resolve => { finish = resolve; }),
  });
  const pin = page.id('btn-pin');
  assert.equal(pin.disabled, false);
  assert.equal(pin['aria-pressed'], 'true');
  await page.save();
  finish(['shortcutFailed:1']);
  await flush();
  assert.equal(page.id('onb-clipboard-menu').hidden, true);
  assert.equal(pin.title, messages.unpinTip[0]);
});

test('a late native failure releases only affected keycaps and a retry reuses them', async () => {
  let resolveStatus;
  const status = new Promise(resolve => { resolveStatus = resolve; });
  const page = await open({ ...settings(), hotkey_clipboard: 'CommandOrControl+Shift+S' },
    { window_startup_status: () => status });
  const speech = page.id('btn-speak-translation');
  assert.equal(speech['aria-keyshortcuts'], '');
  const rows = ['onb-clipboard-keys', 'empty-clipboard'].map(page.id);
  const caps = new Set(rows.flatMap(row => row.children));
  const capture = page.id('empty-capture').firstElementChild;
  assert.equal(caps.size, 6);
  resolveStatus({ pinned: false, hotkey_errors: ['shortcutFailed:1'] });
  await flush();
  for (const cap of caps) {
    assert.equal(cap.parent, null);
    assert.equal(cap.textContent, '');
  }
  assert.equal(page.id('onb-clipboard-menu').hidden, false);
  assert.equal(speech['aria-keyshortcuts'], 'Meta+Shift+S');
  await page.save();
  for (const row of rows) {
    assert.equal(row.textContent, '⌘⇧S');
    for (const cap of row.children) assert.ok(caps.delete(cap));
  }
  assert.equal(caps.size, 0);
  assert.ok(page.id('empty-capture').firstElementChild === capture);
  assert.equal(page.id('onb-clipboard-menu').hidden, true);
  assert.equal(speech['aria-keyshortcuts'], '');
});

test('native rejection stays on the affected field, with no optimistic tooltip change', async () => {
  for (const [index, lang] of ['en', 'zh-CN', 'zh-TW'].entries()) {
    const page = await open(settings(lang), { save_config: () => { throw 'shortcutFailed:2'; } });
    edit(page.form.elements.hotkey_lens, 'Option+KeyL');
    await page.save();
    assert.equal(page.id('hotkey-lens-error').textContent, messages.shortcutFailed[index].replace('{shortcut}', 'Alt+L'));
    assert.ok(page.id('btn-lens').title.endsWith('⌘⇧3'));
    edit(page.form.elements.hotkey_lens, 'Alt+K');
    assert.equal(page.id('hotkey-lens-error').textContent, '');
  }
});

test('existing global chords feed the recorder, late events and unmodified input do not', async () => {
  const page = await open();
  const row = page.form.elements.hotkey_lens;
  const button = page.id('hotkey-lens-record');
  button.click();
  press(page, 'x', 'KeyX');
  assert.equal(row.value, defaults[2]);
  assert.equal(page.id('hotkey-lens-error').textContent, messages.hotkeyInvalid[0]);
  await page.emit('hotkey-recorded', [1, 'Shift+Cmd+Digit1']);
  assert.equal(row.value, defaults[0]);
  assert.equal(row['aria-invalid'], 'true');
  assert.equal(button['aria-pressed'], 'false');
  button.click();
  assert.equal(press(page, 'Tab', 'Tab'), false);
  await page.emit('hotkey-recorded', [1, 'Alt+Z']);
  assert.equal(row.value, defaults[0]);
  button.click();
  press(page, 'å', 'KeyA', { ctrlKey: true, altKey: true });
  assert.equal(row.value, 'Control+Alt+A');
  button.click();
  page.id('btn-cancel').click();
  await page.emit('hotkey-recorded', [1, 'Alt+Z']);
  assert.equal(row.value, 'Control+Alt+A');
  assert.equal(button['aria-pressed'], 'false');
});

test('startup failures show the slot, suppress stale hints and disappear after repair', async () => {
  const state = settings('zh-TW');
  const page = await open(state, {
    window_startup_status: () => ({ pinned: false, hotkey_errors: ['shortcutFailed:1'] }),
  });
  assert.equal(page.id('settings-msg').textContent, messages.hotkeyUnavailable[2]);
  assert.equal(page.id('onb-capture-keys').hidden, false);
  assert.ok(page.id('btn-lens').title.endsWith('⌘⇧3'));
  assert.equal(page.id('hotkey-clipboard')['aria-invalid'], 'true');
  edit(page.form.elements.hotkey_lens, 'Alt+K');
  assert.equal(page.id('hotkey-clipboard')['aria-invalid'], 'true');
  edit(page.form.elements.hotkey_clipboard, 'Alt+J');
  await page.save();
  await page.emit('open-settings');
  assert.equal(page.id('hotkey-clipboard-error').textContent, '');
  assert.equal(page.id('settings-msg').textContent, '');
  assert.equal(page.id('onb-capture-keys').hidden, false);
  assert.equal(state.hotkey_clipboard, 'Alt+J');
});

test('recording is isolated from local shortcuts, modified variants stay distinct', async () => {
  let captures = 0;
  const page = await open(settings(), { capture_now: () => { captures++; } });
  assert.equal(page.document.activeElement, page.id('ui-lang'));
  assert.equal(press(page, 'r', 'KeyR', { metaKey: true }), false);
  page.id('btn-cancel').focus();
  assert.equal(press(page, 'R', 'KeyR', { metaKey: true, shiftKey: true }), false);
  assert.equal(press(page, 'r', 'KeyR', { metaKey: true }), true);
  assert.equal(captures, 1);
  page.id('hotkey-clipboard-record').click();
  press(page, 'r', 'KeyR', { metaKey: true });
  await flush();
  assert.equal(captures, 1);
  assert.equal(page.id('hotkey-clipboard-error').textContent, messages.hotkeyReserved[0]);
});

test('rollback failure is localized without echoing native registration details', async () => {
  for (const [index, lang] of ['en', 'zh-CN', 'zh-TW'].entries()) {
    const page = await open(settings(lang), { save_config: () => { throw 'hotkeyRestoreFailed'; } });
    await page.save();
    assert.equal(page.id('settings-msg').textContent, messages.hotkeyRestoreFailed[index]);
    assert.equal(page.id('onb-capture-keys').hidden, true);
    assert.equal(page.id('view-settings').hidden, false);
  }
});

test('native recording belongs to one attempt, including after switching rows or hiding', async () => {
  const events = [];
  const page = await open(settings(), { set_hotkey_recording: args => events.push(args) });
  const { hotkey_capture: capture, hotkey_lens: lens } = page.form.elements;
  page.id('hotkey-capture-record').click();
  page.id('hotkey-lens-record').click();
  const [first, cancel, second] = events;
  assert.equal(first.session, cancel.session);
  assert.notEqual(first.session, second.session);
  await page.emit('hotkey-recorded', [first.session, 'Alt+K']);
  assert.equal(capture.value, defaults[0]);
  assert.equal(lens.value, defaults[2]);
  await page.emit('hotkey-recorded', [second.session, 'Alt+L']);
  assert.equal(lens.value, 'Alt+L');
  page.id('hotkey-capture-record').click();
  page.id('btn-close').click();
  assert.equal(events.at(-1).active, false);
  assert.equal(page.id('hotkey-capture-record')['aria-pressed'], 'false');
});

test('recorder IPC failure allows typing and shows a translated explanation', async () => {
  for (const [index, lang] of ['en', 'zh-CN', 'zh-TW'].entries()) {
    const page = await open(settings(lang), { set_hotkey_recording: () => { throw 'unavailable'; } });
    page.id('hotkey-lens-record').click();
    await flush();
    assert.equal(page.id('hotkey-lens-record')['aria-pressed'], 'false');
    assert.equal(page.id('hotkey-lens-error').textContent, messages.hotkeyRecordFailed[index]);
    edit(page.form.elements.hotkey_lens, 'Alt+L');
    assert.equal(page.id('hotkey-lens-error').textContent, '');
  }
});

test('startup reports multiple failures, retries unchanged settings and only hides affected hints', async () => {
  let saves = 0;
  const page = await open(settings(), {
    window_startup_status: () => ({ pinned: false, hotkey_errors: ['shortcutFailed:0', 'shortcutFailed:2'] }),
    save_config: () => { saves++; },
  });
  assert.equal(page.id('onb-capture-keys').hidden, true);
  assert.equal(page.id('onb-capture-menu').hidden, false);
  assert.equal(page.id('btn-lens').title, messages.lens[0]);
  for (const [slot, name] of ['capture', 'clipboard', 'lens'].entries()) {
    assert.equal(page.id('hotkey-' + name)['aria-invalid'], String(slot !== 1));
  }
  await page.save();
  assert.equal(saves, 1);
  assert.equal(page.id('onb-capture-keys').hidden, false);
  assert.ok(page.id('btn-lens').title.endsWith('⌘⇧3'));
});

test('an asynchronous rejection never blames a later draft value', async () => {
  let fail;
  const page = await open(settings(), { save_config: () => new Promise((_, reject) => { fail = reject; }) });
  const lens = page.form.elements.hotkey_lens;
  edit(lens, 'Alt+L');
  const saving = page.save();
  edit(lens, 'Alt+K');
  fail('shortcutFailed:2');
  await saving;
  assert.equal(page.id('hotkey-lens-error').textContent, '');
  assert.equal(page.id('settings-msg').textContent, messages.hotkeyDraftChanged[0]);
  assert.equal(lens.value, 'Alt+K');
  assert.ok(page.id('btn-lens').title.endsWith('⌘⇧3'));
});

test('editing one side of a saved duplicate immediately resolves both warnings', async () => {
  const state = settings();
  state.hotkey_clipboard = 'Shift+Cmd+Digit1';
  const page = await open(state, {
    window_startup_status: () => ({ pinned: false, hotkey_errors: ['duplicateShortcut:1', 'duplicateShortcut:0'] }),
  });
  const { hotkey_clipboard: clip, hotkey_capture: capture } = page.form.elements;
  assert.equal(clip['aria-invalid'], 'true');
  assert.equal(capture['aria-invalid'], 'true');
  assert.equal(page.id('onb-capture-keys').hidden, true);
  edit(clip, 'Alt+K');
  assert.equal(clip['aria-invalid'], 'false');
  assert.equal(capture['aria-invalid'], 'false');
  assert.equal(page.id('onb-capture-keys').hidden, true);
  await page.save();
  assert.equal(page.id('onb-capture-keys').hidden, false);
});

test('modified Escape can be recorded without closing settings or triggering local Escape', async () => {
  const page = await open();
  page.id('hotkey-capture-record').click();
  assert.equal(press(page, 'Escape', 'Escape', { altKey: true }), true);
  assert.equal(page.form.elements.hotkey_capture.value, 'Alt+Escape');
  for (const mod of ['metaKey', 'ctrlKey', 'altKey']) {
    assert.equal(press(page, 'Escape', 'Escape', { [mod]: true }), false);
    assert.equal(page.id('view-settings').hidden, false);
  }
});
