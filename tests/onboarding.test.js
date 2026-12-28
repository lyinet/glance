const test = require('node:test');
const assert = require('node:assert/strict');
const { start, flush, read } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');
const { locales } = require('../ui/lib/i18n.js');

const local = 'http://localhost:1234';
const cloud = 'https://example.invalid';
const panels = [
  ['onb', 'onb-perm-open', 'onb-perm-reveal'],
  ['top', 'btn-top-open-perm', 'btn-top-reveal-app'],
  ['diag', 'btn-open-perm', 'btn-reveal-app'],
];
function deferred() {
  let resolve, reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}
function config(base_url = local, ui_lang) {
  const profile = { id: 'default', name: 'Demo', base_url, model: 'demo', temperature: 0.2 };
  return { ...profile, ui_lang, active_profile_id: profile.id, profiles: [profile],
    target_lang: 'ja', ocr_languages: ['auto'], translation_style: 'balanced',
    hotkey_capture: 'Cmd+Shift+7', hotkey_clipboard: 'Cmd+Shift+8', hotkey_lens: 'Cmd+Shift+9' };
}
function checkPanels(id, status, column = 0) {
  const help = status === 'denied' || status === 'permissionUnknown';
  assert.equal(id('settings-perm-banner').hidden, !help);
  assert.equal(id('onb-perm-actions').hidden, !help);
  // The tip inherits visibility from the action group, just like its buttons.
  assert.equal(id('onb-perm-tip').hidden, false);
  assert.equal(id('onb-capture').hidden, status !== 'granted');
  for (const [name, open, reveal] of panels) {
    const tag = id(name + '-perm');
    assert.equal(tag.textContent, messages[status][column]);
    assert.equal(tag.classList.contains('ok'), status === 'granted');
    assert.equal(tag.classList.contains('bad'), status === 'denied');
    // The two groups hide their buttons together. Diagnostics hides only Open and Reveal.
    assert.equal(id(open).hidden, name === 'diag' && !help);
    assert.equal(id(reveal).hidden, name === 'diag' && !help);
    assert.equal(id(name + '-recheck').textContent, messages.checkAgain[column]);
    if (name !== 'onb') assert.equal(id(name + '-recheck').type, 'button');
  }
}

test('hidden permission groups contain all three controls and cannot trigger a system action', async () => {
  // The lightweight DOM flattens markup, so check the actual containers too.
  const html = read('index.html');
  const guide = html.match(/id="onb-perm-actions"[^>]* hidden>([\s\S]*?)<\/div>/)[1];
  assert.match(guide, /aria-describedby="onb-perm-tip"/);
  assert.match(guide, /<p id="onb-perm-tip"[^>]*data-i18n="permissionTip"/);
  const banner = html.match(/id="settings-perm-banner"[^>]* hidden>[\s\S]*?class="perm-banner-actions">([\s\S]*?)<\/div>/)[1];
  const actions = [];
  let checks = 0;
  const { id } = await start('index', config(cloud), {
    check_screen_permission() { checks++; return true; },
    open_screen_permission_settings: () => actions.push('request'),
    reveal_app_in_finder: () => actions.push('finder'),
  });
  checkPanels(id, 'granted');
  for (const [name, open, reveal] of panels) {
    for (const control of [open, reveal, name + '-recheck']) {
      if (name !== 'diag') assert.ok((name === 'onb' ? guide : banner).includes('id="' + control + '"'));
      await id(control).click();
    }
  }
  assert.deepEqual(actions, []);
  assert.equal(checks, 2); // Startup and the always-available diagnostics recheck.
});

test('first run separates translation setup from optional screen access in all locales', async () => {
  for (const [i, code] of locales.entries()) {
    for (const granted of [false, true]) {
      for (const endpoint of [local, cloud]) {
        const setup = endpoint === cloud;
        const { id, locale } = await start('index', config(endpoint, i ? code : undefined),
          { check_screen_permission: () => granted });
        assert.equal(locale(), code);
        assert.equal(id('setup-loading').hidden, true);
        assert.equal(id('onboarding').hidden, !setup && granted);
        assert.equal(id('empty-default').hidden, setup || !granted);
        assert.equal(id('onb-settings').hidden, !setup);
        assert.equal(id('onb-key-tag').hidden, setup);
        assert.equal(id('onb-model-help').hidden, !setup);
        assert.equal(id('onb-clipboard').hidden, setup);
        assert.equal(id('onb-scope').textContent, messages.permissionScope[i]);
        assert.equal(id('onb-perm-tip').textContent, messages.permissionTip[i]);
        checkPanels(id, granted ? 'granted' : 'denied', i);
      }
    }
  }
});

test('startup does not flash a configured service or screen shortcut before checks settle', async () => {
  const service = deferred(), permission = deferred();
  const { id } = await start('index', {}, { get_config: () => service.promise,
    check_screen_permission: () => permission.promise });
  assert.equal(id('setup-loading').hidden, false);
  assert.equal(id('empty-default').hidden, true);
  assert.equal(id('onboarding').hidden, true);
  service.resolve(config(cloud));
  await flush();
  assert.equal(id('onboarding').hidden, false);
  assert.equal(id('onb-key-tag').hidden, true);
  checkPanels(id, 'checking');
  permission.resolve(false);
  await flush();
  checkPanels(id, 'denied');
});

test('a configured clipboard shortcut is available while screen access is still pending', async () => {
  for (const [column, code] of locales.entries()) {
    const permission = deferred();
    const { id, locale } = await start('index', config(local, column ? code : undefined),
      { check_screen_permission: () => permission.promise });
    assert.equal(locale(), code);
    assert.equal(id('setup-loading').hidden, true);
    assert.equal(id('onboarding').hidden, false);
    assert.equal(id('empty-default').hidden, true);
    assert.equal(id('onb-clipboard').hidden, false);
    assert.equal(id('onb-clipboard-keys').textContent, '⌘⇧8');
    checkPanels(id, 'checking', column);
    permission.resolve(true);
    await flush();
    checkPanels(id, 'granted', column);
    assert.equal(id('onboarding').hidden, true);
    assert.equal(id('empty-default').hidden, false);
  }
});

test('returning from settings skips permission controls that disappeared while away', async () => {
  for (const endpoint of [cloud, local]) {
    let granted = false;
    const { id, window, document } = await start('index', config(endpoint),
      { check_screen_permission: () => granted });
    id('onb-recheck').focus();
    await id('btn-settings').click();
    granted = true;
    window.dispatchEvent({ type: 'focus' });
    await flush();
    assert.equal(document.activeElement, id('ui-lang'));
    id('btn-cancel').click();
    assert.equal(document.activeElement?.id, endpoint === cloud ? 'onb-settings' : 'btn-capture');
  }
});

test('relabeling permission status never announces an intermediate check or changes visibility', async () => {
  let granted = false;
  const { id, window } = await start('index', config(), { check_screen_permission: () => granted });
  const labels = [], changes = [];
  for (const [name] of panels) {
    const tag = id(name + '-perm');
    const text = Object.getOwnPropertyDescriptor(tag, 'textContent');
    Object.defineProperty(tag, 'textContent', { ...text, set(value) {
      labels.push(value);
      text.set.call(this, value);
    } });
  }
  for (const name of ['setup-loading', 'onboarding', 'empty-default', 'onb-capture',
    'onb-perm-actions', 'onb-perm-tip', 'settings-perm-banner', ...panels.flatMap(p => p.slice(1))]) {
    const node = id(name);
    let hidden = node.hidden;
    Object.defineProperty(node, 'hidden', {
      get() { return hidden; }, set(value) { changes.push(name); hidden = value; },
    });
  }
  window.applyLanguage('zh-CN');
  checkPanels(id, 'denied', 1);
  assert.deepEqual(labels, Array(3).fill(messages.denied[1]));
  assert.deepEqual(changes, []);
  granted = null;
  await window.refreshPermission();
  checkPanels(id, 'permissionUnknown', 1);
  assert.deepEqual(changes, []);
  granted = false;
  await window.refreshPermission();
  checkPanels(id, 'denied', 1);
  assert.deepEqual(changes, []);
});

test('preflight and focus never request access, read the clipboard or open another app', async () => {
  const actions = [];
  let granted = false, checks = 0;
  const { id, window, document } = await start('index', config(), {
    check_screen_permission() { checks++; return granted; },
    open_screen_permission_settings: () => actions.push('request'),
    reveal_app_in_finder: () => actions.push('finder'),
    capture_now: () => actions.push('capture'),
    retranslate: () => actions.push('translate'),
  });
  id('onb-recheck').focus();
  granted = true;
  window.dispatchEvent({ type: 'focus' });
  await flush();
  checkPanels(id, 'granted');
  assert.equal(document.activeElement, id('btn-capture'));
  assert.equal(id('empty-default').hidden, false);
  assert.equal(id('empty-capture').textContent, '⌘⇧7');
  assert.equal(id('empty-clipboard').textContent, '⌘⇧8');
  assert.equal(id('empty-lens').textContent, '⌘⇧9');
  granted = false;
  window.dispatchEvent({ type: 'focus' });
  await flush();
  checkPanels(id, 'denied');
  assert.equal(id('onb-clipboard-keys').textContent, '⌘⇧8');
  assert.equal(checks, 3);
  assert.deepEqual(actions, []);
});

test('disabled or unavailable shortcuts never suggest a default shortcut', async () => {
  const { id } = await start('index', { ...config(), hotkey_capture: '', hotkey_lens: '' },
    { window_startup_status: () => ({ pinned: false, hotkey_errors: ['shortcutFailed:1'] }),
      check_screen_permission: () => true });
  assert.equal(id('empty-capture').hidden, true);
  assert.equal(id('empty-select').hidden, true);
  assert.equal(id('empty-menu').hidden, false);
  assert.equal(id('empty-menu').textContent, messages.captureWithoutKey[0]);
  assert.equal(id('onb-clipboard-shortcut').hidden, true);
  assert.equal(id('onb-clipboard-menu').hidden, false);
  assert.equal(id('onb-clipboard-menu').textContent, messages.clipboardHint[0]);
  for (const name of ['empty-clipboard', 'empty-lens', 'onb-clipboard-keys', 'onb-capture-keys']) {
    assert.equal(id(name).hidden, true);
  }
});

test('failed and malformed checks stay recoverable and never count as a denial or grant', async () => {
  let value = 'fail';
  const { id, window, document } = await start('index', config(cloud), {
    check_screen_permission() { if (value === 'fail') throw Error('fixture'); return value; },
  });
  checkPanels(id, 'permissionUnknown');
  window.applyLanguage('zh-TW');
  checkPanels(id, 'permissionUnknown', 2);
  value = 1;
  await id('onb-recheck').click();
  checkPanels(id, 'permissionUnknown', 2);
  assert.equal(id('onb-perm-msg').textContent, messages.checkFailed[2]);
  value = true;
  id('onb-recheck').focus();
  await id('onb-recheck').click();
  checkPanels(id, 'granted', 2);
  assert.equal(document.activeElement, id('onb-settings'));
  assert.equal(id('onb-perm-msg').hidden, true);
  assert.equal(id('onboarding').hidden, false);
});

test('five manual denials keep one live region visible through language changes until grant', async () => {
  let granted = false, checks = 0;
  const { id, window, document } = await start('index', config(), {
    check_screen_permission() { checks++; return granted; },
  });
  const button = id('onb-recheck'), feedback = id('onb-perm-msg');
  const controls = panels.flatMap(([name, open, reveal]) => [id(name + '-recheck'), id(open), id(reveal)]);
  const writes = [];
  let hidden = feedback.hidden;
  Object.defineProperty(feedback, 'hidden', {
    get() { return hidden; }, set(value) { writes.push(value); hidden = value; },
  });
  assert.equal(hidden, true);
  button.focus();
  for (let i = 0; i < 5; i++) {
    const pending = button.click();
    id('diag-recheck').click();
    for (const control of controls) assert.equal(control['aria-disabled'], 'true');
    const column = i % locales.length;
    window.applyLanguage(locales[column]);
    assert.equal(feedback.hidden, false);
    assert.equal(feedback.textContent, messages.checking[column]);
    assert.equal(feedback.classList.contains('bad'), false);
    await pending;
    assert.equal(checks, i + 2);
    assert.equal(feedback.textContent, messages.permissionStillDenied[column]);
    assert.equal(feedback.classList.contains('bad'), true);
    assert.equal(document.activeElement, button);
    for (const control of controls) assert.equal(control['aria-disabled'], 'false');
  }
  window.applyLanguage('en');
  assert.equal(feedback.textContent, messages.permissionStillDenied[0]);
  assert.deepEqual(writes, [false]);
  granted = true;
  await button.click();
  assert.deepEqual(writes, [false, true]);
  assert.equal(feedback.textContent, '');
  assert.equal(document.activeElement, id('btn-capture'));
  checkPanels(id, 'granted');
});

test('newer focus check wins over manual recheck and releases all controls', async () => {
  const pending = deferred();
  let checks = 0;
  const { id, window } = await start('index', config(), {
    check_screen_permission: () => [false, pending.promise, true][checks++],
  });
  const first = id('onb-recheck').click();
  id('onb-recheck').click();
  assert.equal(checks, 2);
  assert.equal(id('onb-perm-msg').textContent, messages.checking[0]);
  window.dispatchEvent({ type: 'focus' });
  await flush();
  pending.reject(Error('late'));
  await first;
  assert.equal(checks, 3);
  checkPanels(id, 'granted');
  for (const [name] of panels) assert.equal(id(name + '-recheck')['aria-disabled'], 'false');
  assert.equal(id('onboarding').hidden, true);
});

test('all permission actions report localized failures locally and can retry without submitting', async () => {
  let opens = 0, reveals = 0, saves = 0, fail = true;
  const { id, window } = await start('index', config(), {
    open_screen_permission_settings() { opens++; if (fail) throw Error('fixture'); },
    reveal_app_in_finder() { reveals++; throw Error('fixture'); },
    save_config() { saves++; },
  });
  for (const [i, [name, open, reveal]] of panels.entries()) {
    if (name === 'top') await id('btn-settings').click();
    fail = true;
    const result = id(open).click();
    id(open).click();
    await result;
    assert.equal(opens, 2 * i + 1);
    const notice = id(name + '-perm-msg');
    assert.equal(notice.hidden, false);
    assert.equal(notice.textContent, messages.openSettingsFailed[i]);
    window.applyLanguage(locales[(i + 1) % 3]);
    assert.equal(notice.textContent, messages.openSettingsFailed[(i + 1) % 3]);
    await id(reveal).click();
    assert.equal(notice.textContent, messages.revealFailed[(i + 1) % 3]);
    fail = false;
    await id(open).click();
    assert.equal(notice.textContent, messages.permOpened[(i + 1) % 3]);
  }
  assert.deepEqual([opens, reveals, saves], [6, 3, 0]);
});

test('settings and diagnostics recheck, restore focus and preserve the unsaved form', async () => {
  let granted = false;
  const { id, form, document, window } = await start('index', config(), { check_screen_permission: () => granted });
  await id('btn-settings').click();
  form.elements.model.value = 'draft';
  granted = true;
  id('top-recheck').focus();
  await id('top-recheck').click();
  checkPanels(id, 'granted');
  assert.equal(document.activeElement, id('ui-lang'));
  granted = false;
  id('diag-recheck').focus();
  await id('diag-recheck').click();
  checkPanels(id, 'denied');
  assert.equal(document.activeElement, id('diag-recheck'));
  assert.equal(id('diag-perm-msg').textContent, messages.permissionStillDenied[0]);
  id('btn-open-perm').focus();
  granted = true;
  await window.refreshPermission();
  assert.equal(document.activeElement, id('diag-recheck'));
  assert.equal(id('diag-perm-msg').hidden, true);
  granted = false;
  await window.refreshPermission();
  form.elements.model.focus();
  granted = true;
  await window.refreshPermission();
  assert.equal(document.activeElement, form.elements.model);
  assert.equal(form.elements.model.value, 'draft');
});

test('setup saves a local model and locale, returns to the remaining step, and survives reload', async () => {
  const state = config(cloud);
  const { id, form, save, document } = await start('index', state);
  id('onb-settings').focus();
  await id('onb-settings').click();
  form.elements.base_url.value = local;
  id('ui-lang').value = 'zh-CN';
  await save();
  assert.equal(state.base_url, local);
  assert.equal(state.ui_lang, 'zh-CN');
  id('btn-cancel').click();
  assert.equal(document.activeElement, id('onb-perm-open'));
  assert.equal(id('onb-settings').hidden, true);
  assert.equal(id('onb-clipboard').hidden, false);
  checkPanels(id, 'denied', 1);
  const reload = await start('index', state, { check_screen_permission: () => true });
  assert.equal(reload.locale(), 'zh-CN');
  assert.equal(reload.id('onboarding').hidden, true);
});

test('settings read failures are recoverable and late navigation never hides a new result', async () => {
  const pending = deferred();
  let reads = 0;
  const { id, emit } = await start('index', {}, {
    get_config() { if (++reads < 3) throw Error('fixture'); return pending.promise; },
  });
  assert.equal(id('onb-config-error').hidden, false);
  await id('onb-settings').click();
  assert.equal(id('onb-config-error').hidden, false);
  const attempt = id('onb-settings').click();
  emit('glance', { kind: 'source', id: 1, text: 'Example', mode: 'translate' });
  pending.resolve(config());
  await attempt;
  assert.equal(id('view-main').hidden, false);
  assert.equal(id('result').hidden, false);
  assert.equal(id('source').value, 'Example');
});

test('a late launch read cannot replace the service, shortcuts or locale from a newer settings read', async () => {
  const pending = deferred();
  let reads = 0;
  const { id, locale } = await start('index', {}, {
    get_config: () => ++reads === 1 ? pending.promise : config(local, 'zh-TW'),
  });
  await id('btn-settings').click();
  pending.resolve({ ...config(cloud, 'en'), hotkey_clipboard: '' });
  await flush();
  id('btn-cancel').click();
  assert.equal(locale(), 'zh-TW');
  assert.equal(id('onb-key-tag').hidden, false);
  assert.equal(id('onb-clipboard-shortcut').hidden, false);
  assert.equal(id('onb-clipboard-keys').textContent, '⌘⇧8');
});

test('a late system action failure never undoes a grant or becomes a stale notice after revocation', async () => {
  const action = deferred();
  let granted = false;
  const { id, window } = await start('index', config(), {
    open_screen_permission_settings: () => action.promise, check_screen_permission: () => granted,
  });
  const open = id('onb-perm-open').click();
  granted = true;
  window.dispatchEvent({ type: 'focus' });
  await flush();
  granted = false;
  window.dispatchEvent({ type: 'focus' });
  await flush();
  action.reject(Error('late'));
  await open;
  checkPanels(id, 'denied');
  assert.equal(id('onb-perm-msg').hidden, true);
});
