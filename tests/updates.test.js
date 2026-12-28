// All release data and native commands are synthetic. No config files or network.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');
const { locales } = require('../ui/lib/i18n.js');
const current = '0.99.0';
const available = { current, latest: '0.100.0', status: 'available' };

async function open(ui_lang, handlers = {}) {
  const profile = { id: 'default', name: 'Example', base_url: 'http://localhost:1234', model: 'demo', temperature: 0.2 };
  const app = await start('index', {
    ...profile, ui_lang, active_profile_id: profile.id, profiles: [profile],
    target_lang: 'ja', ocr_languages: ['auto'], translation_style: 'balanced',
    hotkey_capture: 'Cmd+Shift+7', hotkey_clipboard: 'Cmd+Shift+8', hotkey_lens: 'Cmd+Shift+9',
  }, {
    get_diagnostics: () => ({ version: current, schema_version: 1, total_translations: 3 }),
    ...handlers,
  });
  await app.id('btn-settings').click();
  await flush();
  return {
    ...app, check: app.id('btn-check-updates'), releases: app.id('btn-releases'),
    status: app.id('update-status'), installed: app.id('installed-version'), error: app.id('releases-error'),
  };
}

test('updates are opt-in across startup, settings, focus and reopen, with accessible English defaults', async () => {
  let calls = 0;
  const { id, check, releases, window, status, installed, locale } = await open(undefined, {
    check_for_updates: () => ++calls, open_releases: () => ++calls,
  });
  assert.equal(locale(), 'en');
  assert.equal(check.textContent, messages.checkUpdates[0]);
  assert.equal(releases.textContent, messages.viewReleases[0]);
  assert.equal(installed.textContent, messages.installedVersion[0].replace('{version}', current));
  assert.equal(status.role, 'status');
  assert.equal(status['aria-atomic'], 'true');
  assert.equal(check['aria-describedby'], 'updates-hint update-status');
  assert.equal(check.type, 'button');
  assert.equal(releases.type, 'button');
  assert.ok(id('diag-stats').textContent.includes('v1'));
  window.dispatchEvent({ type: 'focus' });
  id('btn-cancel').click();
  await id('btn-settings').click();
  await flush();
  assert.equal(calls, 0);
  assert.equal(status.textContent, '');
});

for (const [column, locale] of locales.entries()) {
  test('stable, newer and ahead results keep the installed version and draft settings / ' + locale, async () => {
    let reply, checks = 0, opens = 0;
    const { id, form, check, releases, status, installed } = await open(locale, {
      check_for_updates: (args) => { checks++; assert.equal(args, undefined); return reply; },
      open_releases: () => ++opens,
    });
    assert.equal(check.textContent, messages.checkUpdates[column]);
    assert.equal(releases.textContent, messages.viewReleases[column]);
    assert.equal(id('updates-hint').textContent, messages.updatesHint[column]);
    form.elements.model.value = 'unsaved';
    for (const [outcome, latest, key] of [
      ['available', '0.100.0', 'updateAvailable'], ['current', current, 'updateCurrent'],
      ['ahead', '0.98.0', 'updateAhead'],
    ]) {
      reply = { current, latest, status: outcome };
      await check.click();
      assert.equal(installed.textContent, messages.installedVersion[column].replace('{version}', current));
      assert.equal(status.textContent, messages[key][column].replace('{latest}', latest));
      assert.ok(status.classList.contains('ok'));
      assert.equal(check['aria-disabled'], 'false');
    }
    assert.equal(opens, 0);
    assert.equal(checks, 3);
    assert.equal(form.elements.model.value, 'unsaved');
  });

  test('each recheck replaces the previous result, including failures and manual retry / ' + locale, async () => {
    let failure, checks = 0;
    const { check, status } = await open(locale, {
      check_for_updates: () => { checks++; if (failure) throw failure; return available; },
    });
    const success = messages.updateAvailable[column].replace('{latest}', available.latest);
    for (let i = 1; i <= 2; i++) {
      await check.click();
      assert.equal(checks, i);
      assert.equal(status.textContent, success);
    }
    for (const [error, key] of [
      ['unavailable', 'updateUnavailable'], ['limited', 'updateLimited'],
      ['invalid', 'updateInvalid'], ['network', 'updateFailed'],
      [new Error('external response'), 'updateFailed'],
    ]) {
      failure = error;
      await check.click();
      assert.equal(status.textContent, messages[key][column]);
      assert.ok(status.classList.contains('err'));
      assert.equal(status.classList.contains('ok'), false);
      assert.equal(check['aria-disabled'], 'false');
    }
    failure = null;
    await check.click();
    assert.equal(checks, 8);
    assert.equal(status.textContent, success);
    assert.equal(status.classList.contains('err'), false);
  });
}

test('keyboard repeat and reopening settings share an in-flight check without stealing focus', async () => {
  const pending = Promise.withResolvers();
  let count = 0;
  const { id, check, document, keydown, status } = await open('en', {
    check_for_updates: () => { count++; return pending.promise; },
  });
  check.focus();
  keydown('Enter');
  keydown(' ');
  assert.equal(document.activeElement, check);
  assert.equal(check['aria-disabled'], 'true');
  assert.equal(status.textContent, messages.updateChecking[0]);
  id('btn-cancel').click();
  await id('btn-settings').click();
  await check.click();
  assert.equal(count, 1);
  pending.resolve(available);
  await flush();
  assert.equal(document.activeElement, id('ui-lang'));
  assert.equal(check['aria-disabled'], 'false');
  assert.ok(status.textContent.includes(available.latest));
});

test('language changes refresh checking, result and browser failure without more requests', async () => {
  const pending = Promise.withResolvers();
  let count = 0;
  const { id, check, releases, save, installed, status, error } = await open('en', {
    check_for_updates: () => { count++; return pending.promise; },
    open_releases: () => { throw new Error('external message'); },
  });
  const task = check.click();
  id('ui-lang').value = 'zh-CN';
  await save();
  assert.equal(status.textContent, messages.updateChecking[1]);
  pending.resolve(available);
  await task;
  await releases.click();
  assert.equal(error.textContent, messages.releasesFailed[1]);
  assert.equal(status.textContent, messages.updateAvailable[1].replace('{latest}', available.latest));
  id('ui-lang').value = 'zh-TW';
  await save();
  assert.equal(error.textContent, messages.releasesFailed[2]);
  assert.equal(installed.textContent, messages.installedVersion[2].replace('{version}', current));
  assert.equal(status.textContent, messages.updateAvailable[2].replace('{latest}', available.latest));
  assert.equal(count, 1);
});

test('opening releases is explicit, parameterless and independent of a failed check', async () => {
  const pending = Promise.withResolvers();
  const calls = [];
  const { check, releases, error, status } = await open('en', {
    check_for_updates: () => { throw 'limited'; },
    open_releases: (args) => { calls.push(args); if (calls.length === 1) return pending.promise; },
  });
  await check.click();
  const first = releases.click();
  await releases.click();
  assert.deepEqual(calls, [undefined]);
  assert.equal(releases['aria-disabled'], 'true');
  pending.reject('not shown');
  await first;
  assert.equal(releases['aria-disabled'], 'false');
  assert.equal(error.textContent, messages.releasesFailed[0]);
  await releases.click();
  assert.deepEqual(calls, [undefined, undefined]);
  assert.equal(error.textContent, '');
  assert.equal(status.textContent, messages.updateLimited[0]);
});

test('unrecognized replies never claim success and a valid result works without diagnostics', async () => {
  let reply;
  const { check, status, installed } = await open('en', {
    get_diagnostics: () => { throw 'unavailable'; }, check_for_updates: () => reply,
  });
  for (reply of [undefined, {}, { ...available, current: 7 }, { ...available, latest: {} }, { ...available, latest: '' }, { ...available, status: 'unexpected' }]) {
    await check.click();
    assert.equal(status.textContent, messages.updateInvalid[0]);
    assert.equal(installed.textContent, '');
  }
  reply = available;
  await check.click();
  assert.ok(installed.textContent.includes(current));
  assert.ok(status.textContent.includes(available.latest));
});
