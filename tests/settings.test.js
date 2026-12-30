// All configuration, files, webviews and events in these tests are synthetic.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const { locales } = require('../ui/lib/i18n.js');
const messages = require('../ui/lib/messages.js');
const indexSettings = require('../ui/lib/settings-search.js');

function prefs(ui_lang = 'en') {
  return {
    ui_lang, target_lang: 'en', ocr_languages: ['auto'], translation_style: 'balanced',
    dictionary_mode: true, offline_dictionary_only: false, auto_collect: true,
    auto_copy: false, hide_on_blur: true, lens_interval_ms: 800,
    lens_font_size: 22, lens_show_src: true, lens_opacity: 0.9,
  };
}
const incoming = {
  ui_lang: 'zh-TW', target_lang: 'ja', ocr_languages: ['fr-FR', 'zh-Hant'], translation_style: 'technical',
  dictionary_mode: false, offline_dictionary_only: true, auto_collect: false,
  auto_copy: true, hide_on_blur: false, lens_interval_ms: 1251,
  lens_font_size: 34, lens_show_src: false, lens_opacity: 0.75,
};
async function open(current, handlers = {}, config = {}) {
  const profile = { id: 'default', name: 'Default profile', model: 'local',
    base_url: 'http://localhost:1234', temperature: 0.2 };
  const state = { ...current, ...profile, profiles: [profile], active_profile_id: profile.id,
    hotkey_capture: 'CommandOrControl+Shift+1', history_limit: 200, ...config };
  const main = await start('index', state, {
    preview_settings: () => ({ current, incoming }), ...handlers,
  });
  await main.id('btn-settings').click();
  const file = main.id('settings-file');
  return {
    ...main, state, status: () => main.id('settings-transfer-msg').textContent,
    choose: (f = { size: 2, text: async () => '{}' }) => {
      file.files = f ? [f] : [];
      file.value = 'sample.json';
      return file.onchange({ target: file });
    },
  };
}

test('importing another language relabels an active shortcut warning', async () => {
  const main = await open(prefs(), {
    window_startup_status: () => ({ pinned: false, hotkey_errors: ['shortcutFailed:1'] }),
  });
  const message = main.id('settings-msg');
  assert.equal(message.textContent, messages.hotkeyUnavailable[0]);
  await main.choose();
  await main.id('settings-apply').click();
  assert.equal(main.locale(), incoming.ui_lang);
  assert.equal(message.textContent, messages.hotkeyUnavailable[locales.indexOf(incoming.ui_lang)]);
  assert.equal(message.className, 'msg err');
});

test('current connection results preserve the native response and translate failures', async () => {
  for (const [i, locale] of locales.entries()) {
    let fail = false;
    const main = await open(prefs(locale), {
      test_connection: ({ config }) => {
        assert.equal(config.ui_lang, locale);
        if (fail) throw 'requestFailed';
        return 'Example · 1 ms · {count} $&';
      },
    });
    await main.id('btn-test').click();
    assert.equal(main.id('settings-msg').textContent, 'Example · 1 ms · {count} $&');
    fail = true;
    await main.id('btn-test').click();
    assert.equal(main.id('settings-msg').textContent, messages.requestFailed[i]);
  }
});

test('late connection results cannot restore a previous language after importing preferences', async () => {
  for (const fail of [false, true]) {
    let finish;
    const main = await open(prefs(), {
      test_connection: () => new Promise((resolve, reject) => {
        finish = () => fail ? reject('requestFailed') : resolve('Connected · 1 ms · Example');
      }),
    });
    const message = main.id('settings-msg');
    const pending = main.id('btn-test').click();
    assert.equal(message.textContent, messages.testing[0]);
    await main.choose();
    await main.id('settings-apply').click();
    assert.equal(main.locale(), incoming.ui_lang);
    assert.equal(message.textContent, '');
    await main.id('btn-copy-diag').click();
    finish();
    await pending;
    assert.equal(message.textContent, messages.diagCopied[locales.indexOf(incoming.ui_lang)]);
  }
});

test('preview all portable fields, explicitly apply, re-localize and preserve service drafts and OCR order', async () => {
  for (const [i, locale] of locales.entries()) {
    const current = prefs(locale);
    const next = { ...incoming, ui_lang: locales[(i + 1) % 3] };
    let applied = 0;
    const main = await open(current, {
      preview_settings: ({ jsonContent }) => {
        assert.equal(jsonContent, '{}');
        return { current, incoming: next };
      },
      import_settings: ({ preview }) => {
        applied++;
        assert.deepEqual(preview, { current, incoming: next });
        Object.assign(main.state, preview.incoming);
      },
    });
    const { id, form } = main;
    form.elements.model.value = 'edited';
    id('settings-file').click = () => main.choose();
    id('settings-import').click();
    await flush();
    assert.equal(id('settings-file').value, '');
    assert.equal(id('settings-preview').hidden, false);
    assert.equal(id('settings-changes').children.length, Object.keys(next).length);
    assert.match(id('settings-changes').textContent, /90% → 75%/);
    assert.match(id('settings-changes').textContent, /800 ms → 1251 ms/);
    assert.ok(id('settings-changes').textContent.includes(messages.autoCopy[i]));
    assert.equal(main.locale(), locale);
    assert.equal(applied, 0);
    id('settings-discard').click();
    await id('settings-apply').click();
    assert.equal(applied, 0);
    await id('btn-open-logs').click();
    assert.equal(id('settings-msg').textContent, messages.logsOpened[i]);
    await main.choose();
    await id('settings-apply').click();
    assert.equal(applied, 1);
    assert.equal(id('settings-msg').textContent, '', 'dismiss the old locale’s status after import');
    assert.equal(main.locale(), next.ui_lang);
    assert.equal(main.status(), messages.settingsApplied[(i + 1) % 3]);
    assert.equal(id('settings-preview').hidden, true);
    assert.equal(form.elements.model.value, 'edited');
    assert.equal(form.elements.offline_dictionary_only.checked, true);
    assert.equal(form.elements.ocr_languages.value, 'fr-FR');
    assert.equal(form.elements.history_limit.value, 200);
    assert.equal(form.inert, false);
    await main.save();
    assert.deepEqual(main.state.ocr_languages, next.ocr_languages);
    assert.equal(main.state.model, 'edited');
    assert.equal(main.state.ui_lang, next.ui_lang);
    assert.equal(main.state.lens_interval_ms, 1251);
  }
});

test('transfer previews reuse select options but read labels in the current language', async () => {
  const defaults = prefs();
  const edited = { ...defaults, target_lang: 'ja', ocr_languages: ['fr-FR', 'zh-Hant'], translation_style: 'technical' };
  let current = edited, next;
  const main = await open(current, {
    preview_settings: () => ({ current, incoming: next }),
    preview_settings_reset: () => ({ current, incoming: defaults }),
    import_settings: ({ preview }) => { current = preview.incoming; },
  });
  let reads = 0;
  for (const key of ['ui_lang', 'target_lang', 'ocr_languages', 'translation_style']) {
    for (const option of main.form.elements[key].options) {
      const value = option.value;
      Object.defineProperty(option, 'value', { get() { reads++; return value; } });
    }
  }
  const labels = ['English', '简体中文', '繁體中文'];
  let firstReads;
  for (const [i, lang] of locales.entries()) {
    next = { ...(i === 1 ? edited : defaults), ui_lang: locales[(i + 1) % 3] };
    if (lang === 'zh-TW') await main.id('settings-reset').click();
    else await main.choose();
    const changes = main.id('settings-changes');
    assert.equal(changes.children.length, 4);
    assert.ok(changes.textContent.includes(labels[i] + ' → ' + labels[(i + 1) % 3]));
    for (const pair of [
      [messages.english[i], messages.japanese[i]],
      [messages.ocrAuto[i], messages.french[i] + ', ' + messages.zhTW[i]],
      [messages.balanced[i], messages.technical[i]],
    ]) {
      assert.ok(changes.textContent.includes((i === 1 ? pair : pair.reverse()).join(' → ')));
    }
    firstReads ??= reads;
    assert.equal(reads, firstReads);
    await main.id('settings-apply').click();
    assert.equal(main.locale(), locales[(i + 1) % 3]);
  }
});

test('transfer reuses form controls while checking live drafts and sending only snapshots', async () => {
  const current = prefs();
  const next = { ...current, auto_copy: true, target_lang: 'ja', lens_opacity: 0.75 };
  let calls = 0;
  const main = await open(current, {
    preview_settings: () => ({ current, incoming: next }),
    import_settings: args => {
      calls++;
      assert.deepEqual(Object.keys(args), ['preview']);
      assert.deepEqual(args.preview, { current, incoming: next });
    },
  });
  const controls = main.form.elements;
  const copy = controls.auto_copy, target = controls.target_lang;
  let lookups = 0;
  for (const key of ['auto_copy', 'target_lang', 'lens_opacity']) {
    const field = controls[key];
    Object.defineProperty(controls, key, { get() { lookups++; return field; } });
  }
  await main.choose();
  assert.equal(main.id('settings-changes').children.length, 3);
  target.value = 'fr';
  await main.id('settings-apply').click();
  assert.equal(main.status(), messages.settingsDraft[0]);
  assert.equal(calls, 0);
  assert.equal(copy.checked, false);
  target.value = current.target_lang;
  await main.choose();
  await main.id('settings-apply').click();
  assert.equal(main.status(), messages.settingsApplied[0]);
  assert.equal(calls, 1);
  assert.equal(copy.checked, true);
  assert.equal(target.value, 'ja');
  assert.equal(lookups, 0);
});

test('discard and apply clear detached rows before a shorter preview reuses them', async () => {
  let current = prefs(), next = incoming;
  const main = await open(current, {
    preview_settings: () => ({ current, incoming: next }),
    import_settings: ({ preview }) => { current = preview.incoming; },
  });
  const list = main.id('settings-changes');
  await main.choose();
  const rows = [...list.children];
  const values = rows.map(row => row.firstElementChild);
  assert.equal(rows.length, 13);
  main.id('settings-discard').click();
  assert.equal(list.children.length, 0);
  assert.ok(values.every(node => node.textContent === ''));
  next = prefs('zh-CN');
  await main.choose();
  assert.equal(list.children.length, 1);
  assert.ok(list.firstElementChild === rows[0]);
  assert.ok(rows[0].firstElementChild === values[0]);
  assert.equal(values[0].textContent, 'English → 简体中文');
  await main.id('settings-apply').click();
  assert.equal(list.children.length, 0);
  assert.equal(values[0].textContent, '');
  next = { ...current, auto_copy: true };
  await main.choose();
  assert.equal(list.children.length, 1);
  assert.ok(list.firstElementChild === rows[0]);
  assert.equal(list.textContent, messages.autoCopy[1] + messages.settingsOff[1] + ' → ' + messages.settingsOn[1]);
});

test('each portable preference alone produces just its own localized preview row', async () => {
  const titles = [
    'uiLanguage', 'target', 'ocr', 'style', 'autoDict', 'dictionaryOnly', 'autoCollect',
    'autoCopy', 'autoHide', 'lensInterval', 'settingsFontSize', 'settingsSource', 'opacity',
  ];
  for (const [i, locale] of locales.entries()) {
    const current = prefs(locale);
    let next;
    const main = await open(current, { preview_settings: () => ({ current, incoming: next }) });
    const list = main.id('settings-changes');
    const fields = Object.keys(current);
    assert.equal(fields.length, titles.length);
    for (const [j, key] of fields.entries()) {
      next = { ...current, ocr_languages: current.ocr_languages.slice(),
        [key]: key === 'ui_lang' ? locales[(i + 1) % locales.length] : incoming[key] };
      await main.choose();
      assert.equal(list.children.length, 1, key);
      const values = list.firstElementChild.firstElementChild.textContent;
      assert.equal(list.textContent, messages[titles[j]][i] + values, key);
      main.id('settings-discard').click();
    }
  }
});

test('equal OCR lists, reordered tails and lens-only changes stay distinct across repeated previews', async () => {
  for (const [i, locale] of locales.entries()) {
    const order = ['fr-FR', 'zh-Hant', 'en-US', 'ja-JP'];
    const current = { ...prefs(locale), ocr_languages: order };
    const next = { ...current, ocr_languages: order.slice() };
    let saved;
    const preview = () => ({ current, incoming: next });
    const main = await open(current, {
      preview_settings: preview, preview_settings_reset: preview,
      import_settings: args => { saved = args.preview; },
    });
    const { id, form } = main;
    const list = id('settings-changes');
    form.elements.model.value = 'draft';
    await main.choose();
    assert.equal(main.status(), messages.settingsSame[i]);
    assert.equal(list.children.length, 0);
    next.ocr_languages = [order[0], order[1], order[3], order[2]];
    await main.choose();
    assert.equal(list.children.length, 1);
    assert.ok(list.textContent.includes(messages.ocr[i]));
    next.ocr_languages = order.slice();
    await id('settings-reset').click();
    assert.equal(main.status(), messages.settingsResetSame[i]);
    assert.equal(list.children.length, 0);
    assert.equal(id('settings-preview').hidden, true);
    await id('settings-apply').click();
    assert.equal(saved, undefined);
    next.lens_opacity = 0.75;
    await main.choose();
    assert.equal(list.children.length, 1);
    assert.match(list.textContent, /90% → 75%/);
    await id('settings-apply').click();
    assert.equal(saved.current, current);
    assert.equal(saved.incoming, next);
    assert.equal(form.elements.model.value, 'draft');
  }
});

test('same-language transfers update only changed controls and keep the full OCR sequence', async () => {
  for (const [i, locale] of locales.entries()) {
    const current = { ...prefs(locale), ocr_languages: ['fr-FR', 'en-US', 'ja-JP'] };
    const next = { ...current, ocr_languages: ['fr-FR', 'ja-JP', 'en-US'], auto_copy: true };
    const main = await open(current, {
      preview_settings: () => ({ current, incoming: next }),
      import_settings: ({ preview }) => Object.assign(main.state, preview.incoming),
    });
    const { id, form } = main;
    const list = id('profile-select').firstElementChild;
    const quick = id('profile-quick').firstElementChild;
    assert.ok(list && quick);
    const field = form.elements.target_lang;
    let writes = 0;
    Object.defineProperty(field, 'value', { get: () => current.target_lang, set: () => writes++ });
    form.elements.model.value = 'draft';
    await main.choose();
    assert.equal(id('settings-changes').children.length, 2);
    await id('settings-apply').click();
    assert.equal(main.status(), messages.settingsApplied[i]);
    assert.equal(form.elements.auto_copy.checked, true);
    assert.equal(form.elements.model.value, 'draft');
    assert.equal(writes, 0);
    assert.ok(id('profile-select').firstElementChild === list);
    assert.ok(id('profile-quick').firstElementChild === quick);
    await main.save();
    assert.equal(main.state.model, 'draft');
    assert.deepEqual(main.state.ocr_languages, next.ocr_languages);
  }
});

test('language transfers only refresh localized review labels and idle speech bindings once', async () => {
  let current = prefs(), next;
  const main = await open(current, {
    preview_settings: () => ({ current, incoming: next }),
    import_settings: ({ preview }) => { current = preview.incoming; },
  });
  const badge = main.id('due-badge'), banner = main.id('due-banner');
  const speech = main.id('btn-speak-translation');
  function countWrites(node) {
    const descriptor = Object.getOwnPropertyDescriptor(node, 'textContent');
    let writes = 0;
    Object.defineProperty(node, 'textContent', {
      ...descriptor, set(value) { writes++; descriptor.set.call(this, value); },
    });
    return () => writes;
  }
  const badgeWrites = countWrites(badge), bannerWrites = countWrites(banner);
  const speechWrites = countWrites(speech);
  for (const [column, due] of [[1, 0], [2, 105], [0, 7], [1, 0]]) {
    main.emit('review-count', due);
    const before = [badgeWrites(), bannerWrites(), speechWrites()];
    next = prefs(locales[column]);
    await main.choose();
    await main.id('settings-apply').click();
    assert.equal(main.locale(), next.ui_lang);
    assert.equal(badge.hidden, !due);
    assert.equal(banner.hidden, !due);
    if (due) {
      assert.equal(badge.textContent, due > 99 ? '99+' : String(due));
      assert.equal(banner.textContent, messages.dueBanner[column]
        .replace('{count}', due).replace('{minutes}', Math.max(1, Math.round(due * 0.15))));
    }
    assert.equal(main.id('lex-review').textContent, messages.echo[column] + (due ? ' ' + due : ''));
    assert.equal(speech.title, messages.speakTranslationTip[column]);
    assert.equal(speech.textContent, messages.speakTranslation[column]);
    assert.equal(badgeWrites(), before[0]);
    assert.equal(bannerWrites(), before[1] + Number(!!due));
    assert.equal(speechWrites(), before[2] + 1);
  }
});

test('language imports bind the live endpoint hint once and leave empty status regions alone', async () => {
  let current = prefs(), next;
  const main = await open(current, {
    preview_settings: () => ({ current, incoming: next }),
    import_settings: ({ preview }) => { current = preview.incoming; },
    get_diagnostics: () => ({ version: 'test', total_translations: 17 }),
  });
  await flush();
  const writes = [];
  for (const name of ['key-hint', 'diag-error', 'releases-error', 'update-status']) {
    const node = main.id(name);
    const descriptor = Object.getOwnPropertyDescriptor(node, 'textContent');
    Object.defineProperty(node, 'textContent', {
      ...descriptor, set(value) { writes.push([name, value]); descriptor.set.call(this, value); },
    });
  }
  const endpoint = main.form.elements.base_url;
  for (const [column, local] of [[1, true], [2, false], [0, true]]) {
    next = prefs(locales[column]);
    await main.choose();
    // Recheck silent edits too, without relying on an input event.
    endpoint.value = local ? 'http://localhost:1234' : 'https://example.invalid';
    writes.length = 0;
    await main.id('settings-apply').click();
    const label = local ? 'localHint' : 'keyHint';
    assert.deepEqual(writes, [['key-hint', messages[label][column]]]);
    assert.equal(main.id('key-hint').dataset.i18n, label);
    assert.ok(main.id('diag-stats').textContent.includes(messages.totalTranslations[column].replace('{count}', 17)));
    assert.equal(main.id('installed-version').textContent, messages.installedVersion[column].replace('{version}', 'test'));
  }
});

test('language imports skip clean shortcut rows but recheck edits and translate outstanding issues', async () => {
  let current = prefs(), next;
  const main = await open(current, {
    preview_settings: () => ({ current, incoming: next }),
    import_settings: ({ preview }) => { current = preview.incoming; },
  });
  const input = main.form.elements.hotkey_capture;
  const original = input.value;
  const error = main.id('hotkey-capture-error');
  let toggles = 0;
  const toggle = error.classList.toggle;
  error.classList.toggle = (...args) => { toggles++; return toggle(...args); };
  for (const [column, invalid, checks] of [[1, false, 0], [2, true, 1], [0, true, 2], [1, false, 3], [2, false, 3]]) {
    next = prefs(locales[column]);
    await main.choose();
    input.value = invalid ? 'invalid shortcut' : original;
    await main.id('settings-apply').click();
    assert.equal(error.textContent, invalid ? messages.hotkeyInvalid[column] : '');
    assert.equal(input.getAttribute('aria-invalid'), String(invalid));
    assert.equal(main.id('hotkey-capture-record').textContent, messages.hotkeyRecord[column]);
    assert.equal(toggles, checks);
  }
});

test('language transfers keep an occupied speech shortcut out of translated hints', async () => {
  const main = await open(prefs(), {}, { hotkey_capture: 'CommandOrControl+Shift+S' });
  await main.choose();
  await main.id('settings-apply').click();
  const speech = main.id('btn-speak-translation');
  assert.equal(main.locale(), 'zh-TW');
  assert.equal(speech.getAttribute('aria-keyshortcuts'), '');
  assert.equal(speech.title, messages.speakTranslationLabel[2]);
  assert.equal(speech.getAttribute('aria-label'), messages.speakTranslationLabel[2]);
});

test('confirmation restores focus only if the import trigger lost it during the save', async () => {
  for (const blur of [false, true]) {
    const main = await open(prefs(), {
      preview_settings: () => ({ current: prefs(), incoming: { ...prefs(), auto_copy: true } }),
      import_settings: () => { if (blur) main.id('btn-settings').focus(); },
    });
    const trigger = main.id('settings-import');
    const focus = trigger.focus.bind(trigger);
    let calls = 0;
    trigger.focus = () => { calls++; focus(); };
    await main.choose();
    await main.id('settings-apply').click();
    assert.equal(main.status(), messages.settingsApplied[0]);
    assert.ok(main.document.activeElement === trigger);
    assert.equal(calls, blur ? 2 : 1);
  }
});

test('a language change refreshes both profile labels, including on reset', async () => {
  const current = prefs();
  const next = prefs('zh-TW');
  const main = await open(current, {
    preview_settings: () => ({ current, incoming: next }),
    preview_settings_reset: () => ({ current: next, incoming: current }),
    import_settings: ({ preview }) => Object.assign(main.state, preview.incoming),
  });
  for (const code of ['zh-TW', 'en']) {
    if (code === 'en') await main.id('settings-reset').click();
    else await main.choose();
    await main.id('settings-apply').click();
    assert.equal(main.locale(), code);
    for (const name of ['profile-select', 'profile-quick']) {
      assert.equal(main.id(name).firstElementChild.textContent, messages.defaultProfile[locales.indexOf(code)]);
    }
  }
});

test('language imports and reset keep both menus, the active profile and literal names intact', async () => {
  const profiles = [
    { id: 'default', name: '默认方案' },
    { id: 'local', name: '方案 09' },
    { id: 'other', name: 'Profile 12' },
    { id: 'custom', name: 'Personal {number} $&' },
    { id: 'fallback', name: '' },
  ];
  let current = prefs(), incoming;
  const main = await open(current, {
    preview_settings: () => ({ current, incoming }),
    preview_settings_reset: () => ({ current, incoming: prefs() }),
    import_settings: ({ preview }) => { current = preview.incoming; },
  }, { ...profiles[1], profiles, active_profile_id: 'local' });
  const menus = [main.id('profile-select'), main.id('profile-quick')];
  const options = menus.map(menu => [...menu.children]);
  let customWrites = 0;
  for (const list of options) {
    Object.defineProperty(list[3], 'textContent', {
      get: () => profiles[3].name, set: () => customWrites++,
    });
  }
  main.form.elements.model.value = 'draft';
  for (const code of ['zh-CN', 'zh-TW', 'en']) {
    incoming = prefs(code);
    const reset = code === 'en';
    if (reset) await main.id('settings-reset').click();
    else await main.choose();
    await main.id('settings-apply').click();
    const col = locales.indexOf(code);
    const labels = [messages.defaultProfile[col],
      ...['09', '12'].map(n => messages.profileNumber[col].replace('{number}', n)),
      profiles[3].name, 'fallback'];
    assert.equal(main.locale(), code);
    assert.equal(main.form.elements.model.value, 'draft');
    assert.equal(customWrites, 0);
    assert.ok(main.document.activeElement === main.id(reset ? 'settings-reset' : 'settings-import'));
    for (const [i, menu] of menus.entries()) {
      assert.equal(menu.value, 'local');
      assert.equal(menu.children.length, profiles.length);
      for (const [j, option] of options[i].entries()) {
        assert.ok(menu.children[j] === option);
        assert.equal(option.value, profiles[j].id);
        assert.equal(option.textContent, labels[j]);
      }
    }
  }
});

test('repeated imports follow the live text and tooltip keys across all three languages', async () => {
  let current = prefs(), next;
  const main = await open(current, {
    preview_settings: () => ({ current, incoming: next }),
    import_settings: ({ preview }) => { current = preview.incoming; },
  });
  const edit = main.id('btn-edit'), pin = main.id('btn-pin');
  for (const i of [1, 2, 0]) {
    next = prefs(locales[i]);
    await main.choose();
    const action = i === 2 ? 'done' : 'edit';
    const tip = i === 1 ? 'pinTip' : 'unpinTip';
    edit.dataset.i18n = action;
    pin.setAttribute('data-i18n-title', tip);
    await main.id('settings-apply').click();
    assert.equal(main.status(), messages.settingsApplied[i]);
    assert.equal(edit.textContent, messages[action][i]);
    assert.equal(pin.getAttribute('title'), messages[tip][i]);
    assert.equal(main.form.elements.ui_lang.value, locales[i]);
    assert.ok(main.document.activeElement === main.id('settings-import'));
  }
});

test('reopening settings picks up a renamed profile with the same ID in both menus', async () => {
  const profile = { id: 'local', name: 'Profile 007' };
  let current = prefs(), next;
  const main = await open(current, {
    preview_settings: () => ({ current, incoming: next }),
    import_settings: ({ preview }) => {
      current = preview.incoming;
      Object.assign(main.state, current);
    },
  }, { profiles: [profile], active_profile_id: profile.id });
  for (const [i, code] of locales.entries()) {
    if (i) {
      main.id('btn-cancel').click();
      profile.name = i === 1 ? '方案 05' : 'Personal {number}';
      await main.id('btn-settings').click();
    }
    next = prefs(locales[(i + 1) % locales.length]);
    const label = lang => i === 2 ? profile.name :
      messages.profileNumber[locales.indexOf(lang)].replace('{number}', i ? '05' : '007');
    for (const id of ['profile-select', 'profile-quick']) {
      assert.equal(main.id(id).firstElementChild.textContent, label(code));
    }
    await main.choose();
    await main.id('settings-apply').click();
    for (const id of ['profile-select', 'profile-quick']) {
      assert.equal(main.id(id).firstElementChild.textContent, label(next.ui_lang));
    }
  }
});

test('a language import repairs incomplete or out-of-sync profile menus', async () => {
  for (const missing of [true, false]) {
    const main = await open(prefs());
    const select = main.id('profile-select'), quick = main.id('profile-quick');
    await main.choose();
    if (missing) quick.firstElementChild.remove();
    else select.firstElementChild.value = 'obsolete';
    await main.id('settings-apply').click();
    assert.equal(main.status(), messages.settingsApplied[2]);
    for (const menu of [select, quick]) {
      assert.equal(menu.value, 'default');
      assert.equal(menu.children.length, 1);
      assert.equal(menu.firstElementChild.value, 'default');
      assert.equal(menu.firstElementChild.textContent, messages.defaultProfile[2]);
    }
    assert.equal(quick.hidden, true);
    assert.equal(main.id('btn-profile-del').disabled, true);
  }
});

test('export uses saved settings only, returns the actual unique path, and hides internal errors', async () => {
  for (const [i, code] of locales.entries()) {
    let count = 0;
    const path = 'Downloads/Glance-settings-example-2.json';
    const main = await open(prefs(code), {
      export_settings: args => {
        assert.equal(args, undefined);
        if (++count === 2) throw 'missingHome';
        if (count === 3) throw Error('internal path');
        return path;
      },
    });
    main.form.elements.target_lang.value = 'ko';
    for (const expected of [messages.settingsExported[i].replace('{path}', path), messages.missingHome[i],
      messages.settingsExportFailed[i]]) {
      await main.id('settings-export').click();
      assert.equal(main.status(), expected);
    }
    assert.equal(main.state.target_lang, 'en');
  }
});

test('transfer actions update changed labels and status styles only, including after an error', async () => {
  for (const [i, locale] of locales.entries()) {
    const current = prefs(locale), next = { ...current, auto_copy: true };
    const main = await open(current, {
      preview_settings: () => ({ current, incoming: next }),
      preview_settings_reset: () => ({ current, incoming: next }),
      import_settings: () => {},
    });
    const writes = [];
    for (const [id, prop] of [['settings-review', 'textContent'], ['settings-apply', 'textContent'],
      ['settings-transfer-msg', 'className']]) {
      const node = main.id(id);
      const { get, set } = Object.getOwnPropertyDescriptor(node, prop);
      Object.defineProperty(node, prop, {
        get, set(value) { writes.push(value); set.call(this, value); },
      });
    }
    for (let j = 0; j < 2; j++) {
      await main.choose();
      main.id('settings-discard').click();
    }
    assert.deepEqual(writes, []);
    await main.id('settings-reset').click();
    main.id('settings-discard').click();
    await main.id('settings-reset').click();
    assert.deepEqual(writes, [messages.settingsResetReview[i], messages.settingsResetConfirm[i]]);
    writes.length = 0;
    await main.choose({ size: 16385 });
    assert.equal(main.status(), messages.settingsTooLarge[i]);
    await main.choose();
    await main.id('settings-apply').click();
    assert.equal(main.status(), messages.settingsApplied[i]);
    assert.deepEqual(writes, ['msg err', 'msg ok', messages.settingsReview[i], messages.settingsApply[i]]);
  }
});

test('file size is checked before reading, repeated selection works, invalid previews never apply', async () => {
  for (const [i, code] of locales.entries()) {
    let read = 0;
    let invoked = 0;
    const main = await open(prefs(code), {
      preview_settings: () => { invoked++; throw 'settingsInvalid'; },
    });
    const text = () => { read++; return 'bad'; };
    await main.choose({ size: 16385, text });
    assert.equal(main.status(), messages.settingsTooLarge[i]);
    assert.equal(read, 0);
    await main.choose({ size: 16384, text });
    assert.equal(main.status(), messages.settingsInvalid[i]);
    assert.equal(invoked, 1);
    await main.choose({ size: 12, text: () => { throw Error('local detail'); } });
    assert.equal(main.status(), messages.settingsReadFailed[i]);
    assert.equal(main.id('settings-preview').hidden, true);
    await main.choose(null);
    assert.equal(main.status(), '');
  }
});

test('preview and confirmation both guard every portable form control against new drafts', async () => {
  let imports = 0;
  const main = await open(prefs(), { import_settings: () => imports++ });
  for (const [key, value] of Object.entries(incoming)) {
    const field = main.form.elements[key];
    if (!field) continue;
    const property = field.type === 'checkbox' ? 'checked' : 'value';
    const saved = field[property];
    const draft = Array.isArray(value) ? value[0] : value;
    field[property] = draft;
    await main.choose();
    assert.equal(main.status(), messages.settingsDraft[0], key);
    field[property] = saved;
    await main.choose();
    assert.equal(main.id('settings-preview').hidden, false);
    field[property] = draft;
    await main.id('settings-apply').click();
    assert.equal(main.status(), messages.settingsDraft[0], key);
    assert.equal(field[property], draft);
    field[property] = saved;
  }
  assert.equal(imports, 0);
});

test('draft checks read the current sample interval string at preview and confirmation', async () => {
  let applied = 0;
  const main = await open(prefs(), { import_settings: () => applied++ });
  const interval = main.form.elements.lens_interval_ms;
  interval.value = '';
  await main.choose();
  assert.equal(main.status(), messages.settingsDraft[0]);
  interval.value = '800';
  await main.choose();
  assert.equal(main.id('settings-preview').hidden, false);
  interval.value = '0800';
  await main.id('settings-apply').click();
  assert.equal(main.status(), messages.settingsDraft[0]);
  assert.equal(interval.value, '0800');
  assert.equal(applied, 0);
});

test('reset retries check live controls even when only a Lens preference would change', async () => {
  for (const [i, locale] of locales.entries()) {
    const current = { ...prefs(locale), ocr_languages: ['fr-FR', 'en-US'] };
    const incoming = { ...current, ocr_languages: current.ocr_languages.slice(), lens_font_size: 30 };
    const preview = { current, incoming };
    const writes = [];
    const main = await open(current, {
      preview_settings_reset: () => preview,
      import_settings: args => { writes.push(args.preview); },
    });
    const { id, form, document } = main;
    const fields = form.elements;
    const reset = id('settings-reset'), apply = id('settings-apply');
    fields.model.value = 'draft';
    fields.lens_interval_ms.value = '800';
    fields.hide_on_blur.checked = false;
    await reset.click();
    assert.equal(main.status(), messages.settingsDraft[i]);
    assert.equal(id('settings-preview').hidden, true);

    fields.hide_on_blur.checked = true;
    for (const [field, edit, original] of [
      [fields.ocr_languages, 'en-US', 'fr-FR'],
      [fields.lens_interval_ms, '800.0', '800'],
    ]) {
      await reset.click();
      assert.equal(id('settings-changes').children.length, 1);
      field.value = edit;
      await apply.click();
      assert.equal(main.status(), messages.settingsDraft[i]);
      assert.equal(writes.length, 0);
      assert.equal(field.value, edit);
      assert.equal(id('settings-changes').children.length, 0);
      assert.ok(document.activeElement === reset);
      field.value = original;
    }

    await reset.click();
    await apply.click();
    assert.equal(writes.length, 1);
    assert.ok(writes[0] === preview);
    assert.equal(main.status(), messages.settingsResetDone[i]);
    assert.equal(fields.model.value, 'draft');
    assert.equal(main.locale(), locale);
  }
});

test('draft edits, duplicate confirmation, stale previews and disk failures cannot silently apply', async () => {
  let attempts = 0;
  const main = await open(prefs(), {
    import_settings: () => { throw ++attempts === 1 ? 'settingsConflict' : 'settingsSaveFailed'; },
  });
  const { id, form } = main;
  form.elements.auto_copy.checked = true;
  await main.choose();
  assert.equal(main.status(), messages.settingsDraft[0]);
  assert.equal(id('settings-preview').hidden, true);
  form.elements.auto_copy.checked = false;
  await main.choose();
  form.elements.target_lang.value = 'ko';
  await id('settings-apply').click();
  assert.equal(main.status(), messages.settingsDraft[0]);
  assert.equal(attempts, 0);
  assert.equal(form.elements.target_lang.value, 'ko');
  form.elements.target_lang.value = 'en';
  for (const key of ['settingsConflict', 'settingsSaveFailed']) {
    await main.choose();
    const result = id('settings-apply').click();
    await id('settings-apply').click();
    await result;
    assert.equal(main.status(), messages[key][0]);
    assert.equal(form.inert, false);
    assert.equal(main.locale(), 'en');
    assert.equal(form.elements.target_lang.value, 'en');
  }
  assert.equal(attempts, 2);
});

test('no-op, switching away, and late file or preview responses do not revive an old preview', async () => {
  let release;
  let count = 0;
  const current = prefs();
  const main = await open(current, {
    preview_settings: () => {
      count++;
      if (count === 1) return { current, incoming: structuredClone(current) };
      return new Promise(resolve => { release = resolve; });
    },
  });
  await main.choose();
  assert.equal(main.status(), messages.settingsSame[0]);
  assert.equal(main.id('settings-preview').hidden, true);
  const first = main.choose({ size: 9, text: () => new Promise(r => { release = r; }) });
  await main.choose(null);
  release('old');
  await first;
  assert.equal(count, 1);
  const late = main.choose();
  await flush();
  main.id('btn-cancel').click();
  release({ current, incoming });
  await late;
  assert.equal(main.id('settings-preview').hidden, true);
  assert.equal(main.status(), '');
});

const defaults = { ...prefs(), target_lang: 'zh-CN' };

function search(main, query) {
  const input = main.id('settings-search');
  input.value = query;
  input.oninput();
  return main.document.querySelectorAll('[data-setting]').filter(row => !row.hidden);
}

test('settings prefixes narrow only after normalization and recover on edits and clearing', () => {
  const rows = ['first', 'second', 'third'].map(name => ({
    getAttribute: attr => attr === 'data-setting' ? name : '',
  }));
  const find = indexSettings(rows, {
    first: ['Café', '饮品', '飲品'],
    second: ['Cafe', '咖啡', '咖啡'],
    third: ['Coffee', '饮品', '飲品'],
  });
  const groups = query => find(query).map(hit => hit.group);
  assert.deepEqual(groups('ＣＡ'), ['first', 'second']);
  assert.deepEqual(groups('cafe'), ['second']);
  // A combining mark extends the raw input but changes the normalized prefix.
  assert.deepEqual(groups('cafe\u0301'), ['first']);
  assert.deepEqual(groups('c'), ['first', 'second', 'third']);
  assert.deepEqual(groups('c  飲'), ['first', 'third']);
  assert.deepEqual(groups('c  飲品  é'), ['first']);
  assert.deepEqual(groups('飲品 c'), ['first', 'third']);
  assert.deepEqual(groups('飲品 cx'), []);
  assert.deepEqual(groups('飲品 c'), ['first', 'third']);
  find('飲品 c').pop();
  assert.deepEqual(groups('飲品 c'), ['first', 'third']);
  assert.deepEqual(groups('　  '), ['first', 'second', 'third']);
  assert.deepEqual(groups('咖'), ['second']);
});

test('settings search keeps literal matching after narrowing past the first row', () => {
  const rows = ['one', 'two', 'three', 'four'].map(name => ({
    getAttribute: attr => attr === 'data-setting' ? name : name === 'four' ? 'ＺＯＯＭ' : '',
  }));
  const find = indexSettings(rows, {
    one: ['act', '操作', '操作'],
    two: ['cat', '猫', '貓'],
    three: ['cattle', '牛', '牛'],
    four: ['size', '缩放', '縮放'],
  });
  const groups = text => find(text).map(hit => hit.group);
  assert.deepEqual(groups('ＣＡＴ'), ['two', 'three']);
  assert.deepEqual(groups('catt'), ['three']);
  // The sole remaining hit is the third row, not the first row in the index.
  assert.deepEqual(groups('cattle'), ['three']);
  assert.deepEqual(groups('cattt'), []);
  assert.deepEqual(groups('act'), ['one']);
  assert.deepEqual(groups('猫\tcat'), ['two']);
  assert.deepEqual(groups('貓 act'), []);
  assert.deepEqual(groups('ＺｏｏＭ　縮'), ['four']);
  assert.deepEqual(groups('缩放'), ['four']);
  assert.deepEqual(groups('zooom'), []);
  assert.deepEqual(groups('牛'), ['three']);
});

test('settings character and pair collisions never add hits or drop rows past bit 31', () => {
  const labels = Array(66).fill('other');
  // 一 and 嘀 differ by 2048, so both their character and A-prefixed pair
  // buckets collide. Rows 0, 32 and 64 also share the same row bit.
  labels[0] = 'A一';
  labels[31] = 'A嘀 🔍';
  labels[32] = 'Ａ嘀';
  labels[63] = 'A一 🔍';
  labels[64] = 'a嘀 🔎';
  labels[65] = 'ab bc';
  const rows = labels.map((_, i) => ({
    getAttribute: name => name === 'data-setting' ? String(i) : '',
  }));
  const find = indexSettings(rows, labels.map(label => [label]));
  const positions = query => find(query).map(hit => rows.indexOf(hit.row));
  assert.deepEqual(positions('嘀'), [31, 32, 64]);
  assert.deepEqual(positions('Ａ嘀'), [31, 32, 64]);
  assert.deepEqual(positions('Ａ嘀　🔎'), [64]);
  assert.deepEqual(positions('a一'), [0, 63]);
  assert.deepEqual(positions('🔍'), [31, 63]);
  assert.deepEqual(positions('🔍\t嘀'), [31]);
  assert.deepEqual(positions('一'), [0, 63]);
  assert.deepEqual(positions('abc'), []); // Both pairs exist, but not as one word.
  assert.deepEqual(positions('bc  ab'), [65]);
  assert.equal(positions('').length, rows.length);
});

test('settings prefix and word slot collisions preserve each block and the full prefix mask', () => {
  const labels = Array(97).fill('');
  // 一 and 伀 collide as singles and after "a". The two six-letter
  // words share the same first and last characters, hence the same slot.
  labels[0] = 'A一 abacus copy';
  labels[31] = 'A伀 acdcus coping';
  labels[32] = 'A伀 abacus coping';
  labels[63] = 'A一 acdcus copy';
  labels[64] = 'abacus cop';
  labels[95] = 'A伀 acdcus co';
  labels[96] = '\0a 🔎 ' + 'x'.repeat(33);
  const rows = labels.map((_, i) => ({
    i, getAttribute: name => name === 'data-setting' ? String(i) : '',
  }));
  const find = indexSettings(rows, labels.map(label => [label]));
  const texts = labels.map(label => label.toLowerCase());
  const queries = [
    '一', '伀', '一', 'a一', 'a伀', 'a一', 'abacus', 'acdcus', 'ＡＢＡＣＵＳ',
    'a伀 abacus', 'a一 acdcus', 'acdcus a伀', 'a一', 'a伀',
    'co', 'cop', 'copy', 'cop', 'coping', 'co', 'co abacus', 'copy', 'co',
    'missing', 'miss', 'co', 'z', '🔎', '\0a', 'a', '\0a', '🔎',
    'x'.repeat(32), 'x'.repeat(33), 'x'.repeat(34), 'x'.repeat(33), '',
  ];
  for (const query of queries) {
    const terms = query.normalize('NFKC').toLowerCase().split(/\s+/);
    const expected = rows.filter(({ i }) => terms.every(term => texts[i].includes(term)));
    assert.deepEqual(find(query).map(hit => hit.row.i), expected.map(row => row.i), query);
  }
});

test('settings single ASCII lookups stay exact across dense masks, bit 31 and shared bits', () => {
  // U+5061 shares the low ten bits of "a". U+4FFF uses the last non-ASCII slot.
  const labels = Array(67).fill('乡');
  labels[0] = 'a';
  labels[1] = '\u5061';
  labels[2] = '\u4fff';
  labels[30] = 'a9 乡';
  labels[31] = 'Ａ９９';
  labels[32] = '9';
  labels[63] = 'a99';
  labels[64] = '乡';
  labels[66] = 'a9';
  const messages = labels.map(text => [text]);
  const rows = labels.map((_, i) => ({
    getAttribute: name => name === 'data-setting' ? String(i) : '',
  }));
  const normalize = text => text.normalize('NFKC').toLowerCase();
  for (const size of [0, 31, 32, 33, 63, 64, 65, 67]) {
    const subset = rows.slice(0, size);
    const find = indexSettings(subset, messages);
    for (const query of ['a', 'Ａ', 'a9', 'a99', 'a9', '9', '９', '乡', '\u5061', '\u4fff', 'a 乡', 'a\n', 'z', '']) {
      const terms = normalize(query).trim().split(/\s+/);
      const expected = subset.filter((_, i) => terms.every(term => normalize(labels[i]).includes(term)));
      const actual = find(query);
      assert.deepEqual(actual.map(hit => hit.row), expected, size + ' rows, ' + query);
      actual.length = 0;
    }
  }
});

test('settings indexing preserves separators for missing labels, empty translations and aliases', () => {
  const row = { getAttribute: name => name === 'data-setting' ? 'first missing empty last' : 'ＴＥＳＴ' };
  const shorter = { getAttribute: name => name === 'data-setting' ? 'empty' : '' };
  const find = indexSettings([row, shorter], { first: ['A', null, '甲'], empty: [], last: ['B', '乙', '丙'] });
  const [hit, blank] = find('');
  assert.deepEqual(hit, { row, group: 'first', text: 'a  甲   b 乙 丙 test' });
  assert.deepEqual(blank, { row: shorter, group: 'empty', text: ' ' });
  assert.deepEqual(find('test'), [hit]);
  assert.deepEqual(find('甲b'), []);
  assert.deepEqual(find('丙test'), []);
  assert.deepEqual(find('甲 b 丙 test'), [hit]);
});

test('settings normalize each row independently across casing, combining marks and literal NULs', () => {
  const labels = [['Ｆﬁ'], ['Α'], ['\u0301Ｂ'], ['İ']];
  for (const embedded of [false, true]) {
    const aliases = ['ΟΣ', 'e', embedded ? 'left\0right' : 'right', '尾'];
    const messages = labels.map(values => values.slice());
    if (embedded) messages[0].push('甲\0乙');
    const rows = aliases.map((alias, i) => ({
      getAttribute: name => name === 'data-setting' ? String(i) : alias,
    }));
    const texts = messages.map((values, i) =>
      [...values, aliases[i]].join(' ').normalize('NFKC').toLowerCase());
    const find = indexSettings(rows, messages);
    assert.deepEqual(find('').map(hit => hit.text), texts);
    assert.deepEqual(find('ος').map(hit => hit.row), [rows[0]]);
    assert.deepEqual(find('é'), []);
    assert.deepEqual(find('right').map(hit => hit.row), [rows[2]]);
    assert.deepEqual(find('\0').map(hit => hit.row), embedded ? [rows[0], rows[2]] : []);
    assert.deepEqual(find('尾').map(hit => hit.row), [rows[3]]);
  }
});

test('settings word extensions can recover rows excluded by an earlier term or an empty result', () => {
  const labels = Array(65).fill('other');
  labels[0] = labels[32] = 'local copy';
  labels[31] = labels[63] = 'remote copying';
  labels[64] = 'local copyright';
  const rows = labels.map((_, i) => ({
    getAttribute: name => name === 'data-setting' ? String(i) : '',
  }));
  const find = indexSettings(rows, labels.map(text => [text]));
  const indices = query => find(query).map(hit => rows.indexOf(hit.row));
  assert.deepEqual(indices('local cop'), [0, 32, 64]);
  assert.deepEqual(indices('ＣＯＰＹ'), [0, 31, 32, 63, 64]);
  assert.deepEqual(indices('local copying'), []);
  assert.deepEqual(indices('copying'), [31, 63]);
  assert.deepEqual(indices('copyright'), [64]);
  assert.deepEqual(indices('cop remote'), [31, 63]);
  assert.deepEqual(indices('copy'), [0, 31, 32, 63, 64]);
});

test('settings edits preserve word boundaries when switching between simple and normalized input', () => {
  const labels = Array(65).fill('other');
  labels[0] = 'a0 z9 目標';
  labels[31] = 'z9 a0';
  labels[32] = 'a0 目標';
  labels[63] = 'a0z9';
  labels[64] = '目標 z9';
  const rows = labels.map((_, i) => ({
    getAttribute: name => name === 'data-setting' ? String(i) : '',
  }));
  const find = indexSettings(rows, labels.map(text => [text]));
  const indices = query => find(query).map(hit => rows.indexOf(hit.row));
  for (const query of ['a0 z9', ' a0 z9', 'a0 z9 ', 'a0  z9', 'a0\tz9', 'Ａ０　Ｚ９', 'z9 a0']) {
    assert.deepEqual(indices(query), [0, 31, 63]);
  }
  assert.deepEqual(indices('a0 z9 目標'), [0]);
  assert.deepEqual(indices('a0 目標'), [0, 32]);
  assert.deepEqual(indices('目標 z9'), [0, 64]);
  assert.deepEqual(indices('目標 '), [0, 32, 64]);
  assert.deepEqual(indices('a0z9'), [63]);
  assert.deepEqual(indices('a0 z9!'), []);
  assert.deepEqual(indices(' '), labels.map((_, i) => i));
});

test('settings edits match an independent full scan across whitespace and Unicode normalization', () => {
  const labels = ['ＣＡＦＥ', 'café', 'caffè', 'ﬃ', 'ＯＣＲ', '复制', '複製', '快捷鍵', '快捷键'];
  const rows = labels.map((_, i) => ({
    getAttribute: name => name === 'data-setting' ? String(i) : i % 2 ? 'Auto 目標' : 'copy 目标',
  }));
  const find = indexSettings(rows, labels.map(label => [label]));
  const normalize = text => text.normalize('NFKC').toLowerCase();
  const texts = rows.map((row, i) => normalize(labels[i] + ' ' + row.getAttribute('data-setting-aliases')));
  const queries = ['c', 'ＣＡ', 'cafe', 'cafe\u0301', 'café\nauto', 'CAFÉ 目標', 'ffi', 'ﬃ\u00a0auto',
    'ocr', 'ocr 目标', 'ocr 目标 目标', 'ocr 目标 no', 'ocr 目标', '目标 ocr', '複', '複製', '复制',
    '快', '快捷', '快捷键', '快捷鍵', 'auto\t快', 'auto\t快 目標', '  ', '', 'Ｏ', 'ＯＣ', 'ＯＣＲ'];
  for (const query of queries.concat(queries.slice().reverse())) {
    const terms = normalize(query).trim().split(/\s+/);
    const expected = rows.filter((row, i) => terms.every(term => texts[i].includes(term)));
    const hits = find(query);
    assert.deepEqual(hits.map(hit => hit.row), expected, query);
    hits.length = 0;
  }
});

test('settings prefix edits keep verified rows separate across blocks and recheck unfinished words', () => {
  const labels = Array(97).fill('common other');
  labels[0] = 'common 刀 copy cat';
  labels[31] = 'common 一 company cart';
  labels[32] = 'common 一 copy cat';
  labels[63] = 'common 刀 company car';
  labels[64] = 'common 一 copy car';
  labels[95] = 'common 一 copy cart';
  labels[96] = 'different 一 copy cart';
  const rows = labels.map((_, i) => ({
    getAttribute: name => name === 'data-setting' ? String(i) : '',
  }));
  const find = indexSettings(rows, labels.map(label => [label]));
  const check = (query, expected) => {
    const hits = find(query);
    assert.deepEqual(hits.map(hit => rows.indexOf(hit.row)), expected, query);
    hits.length = 0;
  };
  // 一 and 刀 collide. Each block also shares its first and last row bits.
  check('common\t一', [31, 32, 64, 95]);
  check('ＣＯＭＭＯＮ\t一 ', [31, 32, 64, 95]);
  check('common\t一  co', [31, 32, 64, 95]);
  check('common\t一  copy　ca', [32, 64, 95]);
  check('common\t一  copy　car', [64, 95]);
  check('common\t一  copy　cart', [95]);
  check('common\t一  copy　cart x', []);
  check('common\t一  copy　cart xx', []);
  check('common\t一  copy', [32, 64, 95]);
  check('copy 一', [32, 64, 95, 96]);
  check('copy 一 cart', [95, 96]);
  assert.equal(find('').length, rows.length);
  check('common 刀', [0, 63]);
  check('common 刀 co', [0, 63]);
  check('common 刀 company', [63]);
});

test('settings search returns stable entries in independent arrays across edits and clears', () => {
  const rows = ['first', 'second'].map(key => ({
    getAttribute: attr => attr === 'data-setting' ? key : '',
  }));
  const entries = [];
  const find = indexSettings(rows, { first: ['copy'], second: ['copy text'] }, (row, group) => {
    const state = { row, group, seen: 0 };
    entries.push(state);
    return state;
  });
  const all = find('');
  assert.deepEqual(entries.map(entry => entry.group), ['first', 'second']);
  for (const query of ['co', 'copy t', 'ＣＯＰＹ　Ｔ', 'text', 'copy', '  ', '']) {
    const hits = find(query);
    assert.notEqual(hits, all);
    assert.equal(hits.pop(), entries[1]);
    entries[1].seen++;
    assert.equal(all.length, 2);
  }
  assert.equal(entries.length, 2);
  assert.equal(all[1].seen, 7);
});

test('the first settings input builds one filter and issues only the requested query', async () => {
  const main = await open(prefs());
  const build = main.window.indexSettings;
  const calls = [];
  let builds = 0;
  main.window.indexSettings = (...args) => {
    builds++;
    const find = build(...args);
    return query => {
      calls.push(query);
      return find(query);
    };
  };
  const rows = main.document.querySelectorAll('[data-setting]');
  rows[0].hidden = true;
  assert.equal(search(main, '  ＯＣＲ  ').length, 1);
  assert.deepEqual(search(main, ''), rows);
  assert.deepEqual(calls, ['ＯＣＲ', '']);
  assert.equal(builds, 1);
});

test('settings search restores initially hidden hits and drops stale heading matches', async () => {
  const main = await open(prefs());
  const rows = main.document.querySelectorAll('[data-setting]');
  const headings = main.document.querySelectorAll('[data-setting-heading]');
  const rowFor = key => rows.find(row => row.getAttribute('data-setting').split(' ').includes(key));
  const ocr = rowFor('ocr');
  const copy = rowFor('autoCopy');
  const translation = headings.find(node => node.getAttribute('data-setting-heading') === 'translation');
  ocr.hidden = translation.hidden = true;
  for (const [query, expected] of [
    ['ocr', [ocr]], ['translation Japanese', [ocr, rowFor('target')]], ['自動複製', [copy]],
    ['missing-setting', []], ['ＯＣＲ', [ocr]], ['自動複製', [copy]], ['missing-setting', []],
    ['missing-setting-x', []], ['ocr', [ocr]], ['   ', rows], ['', rows],
  ]) {
    assert.deepEqual(search(main, query), expected, query);
    const groups = new Set(expected.map(row => row.getAttribute('data-setting').split(' ')[0]));
    for (const node of headings) {
      assert.equal(node.hidden, !groups.has(node.getAttribute('data-setting-heading')), query);
    }
  }
});

test('settings search writes only visibility changes, including the last match under a heading', async () => {
  const main = await open(prefs());
  const input = main.id('settings-search');
  const rows = main.document.querySelectorAll('[data-setting]');
  const headings = main.document.querySelectorAll('[data-setting-heading]');
  const initial = search(main, 'translation Japanese');
  assert.equal(initial.length, 2);
  const heading = headings.find(node => node.getAttribute('data-setting-heading') === 'translation');
  const writes = [];
  for (const node of [...rows, ...headings]) {
    let hidden = node.hidden;
    Object.defineProperty(node, 'hidden', {
      get() { throw Error('unexpected visibility read'); },
      set(value) {
        assert.notEqual(value, hidden);
        hidden = value;
        writes.push(node);
      },
    });
  }
  function edit(value) {
    writes.length = 0;
    input.value = value;
    input.oninput();
  }
  edit('ocr');
  assert.equal(writes.length, 1);
  assert.ok(initial.includes(writes[0]));
  edit('ＯＣＲ');
  assert.equal(writes.length, 0);
  edit('missing-setting');
  assert.equal(writes.length, 2);
  assert.ok(writes.includes(heading));
  edit('missing-setting-x');
  assert.equal(writes.length, 0);
  edit('translation Japanese');
  assert.equal(writes.length, 3);
  assert.ok([heading, ...initial].every(node => writes.includes(node)));
  edit('');
  assert.equal(writes.length, rows.length + headings.length - 3);
});

test('settings search updates same-count groups without rewriting unchanged feedback', async () => {
  const main = await open(prefs());
  const clear = main.id('settings-clear');
  const results = main.id('settings-results');
  const view = main.id('view-settings');
  const [ocr] = search(main, 'ocr');
  const headings = main.document.querySelectorAll('[data-setting-heading]');
  assert.equal(new Set(headings.map(h => h.getAttribute('data-setting-heading'))).size, headings.length);
  const visibleGroups = () => headings.filter(h => !h.hidden).map(h => h.getAttribute('data-setting-heading'));
  assert.deepEqual(visibleGroups(), ['translation']);
  let writes = 0;
  for (const [node, prop] of [[clear, 'hidden'], [results, 'textContent']]) {
    let value = node[prop];
    Object.defineProperty(node, prop, {
      get: () => value,
      set(next) { writes++; value = next; },
    });
  }
  const [copy] = search(main, '自動複製');
  assert.equal(ocr.hidden, true);
  assert.deepEqual(visibleGroups(), ['behavior']);
  view.scrollTop = 100;
  assert.deepEqual(search(main, 'COPY auto'), [copy]);
  assert.equal(view.scrollTop, 0);
  assert.equal(writes, 0);
  assert.equal(search(main, '  ').length, main.document.querySelectorAll('[data-setting]').length);
  assert.equal(view.classList.contains('searching'), false);
  assert.equal(results.textContent, '');
  assert.equal(clear.hidden, false);
  clear.click();
  assert.equal(clear.hidden, true);
  assert.equal(writes, 2);
});

test('settings search refreshes every cached count when an import changes the language', async () => {
  for (const [i, locale] of locales.entries()) {
    const next = (i + 1) % locales.length;
    const current = prefs(locale);
    const main = await open(current, {
      preview_settings: () => ({ current, incoming: prefs(locales[next]) }),
      import_settings: () => {},
    });
    const results = main.id('settings-results');
    const check = (query, count, language) => {
      assert.equal(search(main, query).length, count);
      assert.equal(results.textContent, count
        ? messages.settingsMatches[language].replace('{count}', count)
        : messages.settingsNoResults[language]);
    };
    check('missing-setting', 0, i);
    check('translation Japanese', 2, i);
    check('JSON', 1, i);
    await main.choose();
    await main.id('settings-apply').click();
    assert.equal(main.locale(), locales[next]);
    assert.equal(results.textContent, messages.settingsMatches[next].replace('{count}', 1));
    check('translation Japanese', 2, next);
    check('missing-setting', 0, next);
    check('JSON', 1, next);
  }
});

test('settings search indexes static translations, options and aliases in all locales', async () => {
  for (const [i, locale] of locales.entries()) {
    const main = await open(prefs(locale));
    const rows = main.document.querySelectorAll('[data-setting]');
    const headings = main.document.querySelectorAll('[data-setting-heading]');
    const keys = row => row.getAttribute('data-setting').split(' ');
    for (const row of rows) {
      for (const key of keys(row)) assert.ok(Object.hasOwn(messages, key), key);
      // Indexing and searching must not read any live content.
      for (const prop of ['textContent', 'value', 'innerHTML']) {
        Object.defineProperty(row, prop, { get() { throw Error('live row read'); } });
      }
    }
    for (const [query, key] of [
      ['  ＯＣＲ  japanese  ', 'ocr'], ['快速鍵', 'hotkeys'], ['重置', 'settingsReset'],
      ['重設', 'settingsReset'], ['  COPY　auto', 'autoCopy'], ['自動複製', 'autoCopy'],
      ['主题', 'windowTheme'], ['OpenAI', 'siliconflow'], ['permissions', 'diagnostics'],
      ['history limit', 'historyLimit'], ['github', 'softwareUpdates'], ['JSON', 'settingsSync'],
      ['launch', 'autoStart'], ['TRAnSLATion 目標', 'target'], ['reload pack', 'dictionaryReload'],
    ]) {
      const found = search(main, query);
      assert.equal(found.length, 1, query);
      assert.ok(keys(found[0]).includes(key), query);
      assert.equal(main.id('settings-results').textContent, messages.settingsMatches[i].replace('{count}', 1));
      for (const heading of headings) {
        assert.equal(heading.hidden, heading.getAttribute('data-setting-heading') !== keys(found[0])[0]);
      }
    }
    assert.equal(search(main, '<b>missing</b>').length, 0);
    assert.equal(main.id('settings-results').textContent, messages.settingsNoResults[i]);
    assert.equal(search(main, '  \t ').length, rows.length);
    assert.equal(main.id('settings-results').textContent, '');
    assert.ok(headings.every(h => !h.hidden));
  }
});

test('keyboard search respects IME and recording, preserves edits, and clears on exit', async () => {
  const main = await open(prefs());
  const { id, document, keydown, form } = main;
  const input = id('settings-search');
  const field = form.elements.model;
  field.value = 'unsaved-draft-42';
  field.focus();
  assert.equal(keydown('f', { metaKey: true, isComposing: true }), false);
  assert.equal(document.activeElement, field);
  assert.equal(keydown('f', { metaKey: true }), true);
  assert.equal(document.activeElement, input);
  assert.equal(search(main, field.value).length, 0);
  assert.equal(keydown('F', { ctrlKey: true }), true);
  assert.equal(input.selectionEnd, input.value.length);
  assert.equal(keydown('Enter'), false);
  assert.equal(keydown('Escape', { isComposing: true }), false);
  assert.equal(input.value, field.value);
  assert.equal(keydown('Escape'), true);
  assert.equal(input.value, '');
  assert.equal(id('view-settings').hidden, false);
  search(main, 'history');
  id('settings-clear').click();
  assert.equal(document.activeElement, input);
  assert.equal(id('settings-clear').hidden, true);
  assert.equal(field.value, 'unsaved-draft-42');
  search(main, 'hotkey');
  await id('hotkey-capture-record').click();
  keydown('Escape');
  assert.equal(input.value, 'hotkey');
  id('btn-cancel').click();
  assert.equal(input.value, '');
  await id('btn-settings').click();
  assert.equal(id('settings-sync').hidden, false);
  keydown('Escape');
  assert.equal(id('view-settings').hidden, true);
});

test('native validation reveals filtered fields before the browser tries to focus them', async () => {
  const main = await open(prefs());
  const field = main.form.elements.history_limit;
  const row = main.document.querySelectorAll('[data-setting]').find(n => n['data-setting'].includes('historyLimit'));
  field.value = '2';
  search(main, 'dark');
  assert.equal(row.hidden, true);
  main.form.reportInvalid(field);
  assert.equal(row.hidden, false);
  assert.equal(main.id('settings-search').value, '');
  assert.equal(field.value, '2');
});

test('a hidden shortcut conflict is revealed and focused before Save', async () => {
  let saves = 0;
  const main = await open(prefs(), { save_config: () => saves++ });
  main.form.elements.hotkey_clipboard.value = main.form.elements.hotkey_capture.value;
  search(main, 'dark');
  await main.save();
  assert.equal(saves, 0);
  assert.equal(main.id('settings-search').value, '');
  assert.equal(main.document.activeElement, main.id('hotkey-capture'));
});

test('reset previews the entire portable scope and restores English only after confirmation', async () => {
  for (const [i, locale] of locales.entries()) {
    const current = { ...incoming, ui_lang: locale };
    const changes = { current, incoming: defaults };
    let saved = 0;
    const main = await open(current, {
      preview_settings_reset: args => { assert.equal(args, undefined); return changes; },
      import_settings: ({ preview }) => { assert.deepEqual(preview, changes); saved++; },
    });
    const { id, form, keydown, document } = main;
    const trigger = id('settings-reset');
    form.elements.model.value = 'unsaved';
    form.elements.custom_prompt.value = 'draft';
    form.elements.history_limit.value = '750';
    search(main, '重設');
    await trigger.click();
    assert.equal(id('settings-preview').hidden, false);
    assert.equal(id('settings-review').textContent, messages.settingsResetReview[i]);
    assert.equal(id('settings-apply').textContent, messages.settingsResetConfirm[i]);
    assert.equal(id('settings-changes').children.length, locale === 'en' ? 12 : 13);
    assert.equal(main.locale(), locale);
    assert.equal(saved, 0);
    keydown('Escape');
    assert.equal(id('settings-preview').hidden, true);
    assert.equal(document.activeElement, trigger);
    assert.equal(id('settings-search').value, '重設');
    assert.equal(saved, 0);
    await trigger.click();
    const applying = id('settings-apply').click();
    assert.equal(id('settings-search-bar').inert, true);
    await id('settings-apply').click();
    await applying;
    assert.equal(saved, 1);
    assert.equal(id('settings-search-bar').inert, false);
    assert.equal(main.status(), messages.settingsResetDone[0]);
    assert.equal(id('settings-results').textContent, messages.settingsMatches[0].replace('{count}', 1));
    assert.equal(main.locale(), 'en');
    assert.equal(document.activeElement, trigger);
    assert.equal(form.elements.target_lang.value, 'zh-CN');
    assert.equal(form.elements.ocr_languages.value, 'auto');
    assert.equal(form.elements.auto_copy.checked, false);
    assert.equal(form.elements.model.value, 'unsaved');
    assert.equal(form.elements.custom_prompt.value, 'draft');
    assert.equal(form.elements.history_limit.value, '750');
  }
});

test('reset rejects drafts at preview and confirmation, no-op and load failures never save', async () => {
  let saved = 0;
  let current = prefs();
  const main = await open(current, {
    preview_settings_reset: () => {
      if (!current) throw Error('internal');
      return { current, incoming: defaults };
    },
    import_settings: () => saved++,
  });
  const { id, form } = main;
  const reset = () => id('settings-reset').click();
  form.elements.auto_copy.checked = true;
  await reset();
  assert.equal(main.status(), messages.settingsDraft[0]);
  form.elements.auto_copy.checked = false;
  await reset();
  assert.equal(id('settings-preview').hidden, false);
  form.elements.target_lang.value = 'ja';
  await id('settings-apply').click();
  assert.equal(main.status(), messages.settingsDraft[0]);
  assert.equal(form.elements.target_lang.value, 'ja');
  current = defaults;
  form.elements.target_lang.value = defaults.target_lang;
  await reset();
  assert.equal(main.status(), messages.settingsResetSame[0]);
  current = null;
  await reset();
  assert.equal(main.status(), messages.settingsResetFailed[0]);
  assert.equal(id('settings-preview').hidden, true);
  assert.equal(saved, 0);
});

test('reset and import previews invalidate each other and stale replies after filtering or leaving', async () => {
  let release;
  const current = prefs();
  const main = await open(current, {
    preview_settings_reset: () => new Promise(resolve => { release = () => resolve({ current, incoming: defaults }); }),
  });
  const { id } = main;
  const reset = () => id('settings-reset').click();
  const first = reset();
  await main.choose();
  release();
  await first;
  assert.equal(id('settings-review').textContent, messages.settingsReview[0]);
  assert.equal(id('settings-apply').textContent, messages.settingsApply[0]);
  const second = reset();
  assert.equal(id('settings-preview').hidden, true);
  search(main, 'history');
  search(main, '');
  release();
  await second;
  assert.equal(id('settings-preview').hidden, true);
  const third = reset();
  release();
  await third;
  assert.equal(id('settings-preview').hidden, false);
  search(main, 'dark');
  assert.equal(id('settings-preview').hidden, true);
  search(main, '');
  const last = reset();
  id('btn-cancel').click();
  release();
  await last;
  assert.equal(id('settings-preview').hidden, true);
});

test('failed reset leaves locale and edits unchanged and supports retry', async () => {
  let attempts = 0;
  const main = await open(incoming, {
    preview_settings_reset: () => ({ current: incoming, incoming: defaults }),
    import_settings: () => { if (++attempts < 3) throw attempts === 1 ? 'settingsConflict' : 'disk'; },
  });
  for (const key of ['settingsConflict', 'settingsSaveFailed', 'settingsResetDone']) {
    await main.id('settings-reset').click();
    await main.id('settings-apply').click();
    const applied = attempts === 3;
    assert.equal(main.status(), messages[key][applied ? 0 : 2]);
    assert.equal(main.locale(), applied ? 'en' : 'zh-TW');
    assert.equal(main.form.elements.auto_copy.checked, !applied);
  }
});

const initial = { font_size: 22, interval_ms: 800, opacity: 0.9, show_src: true };
const imported = { font_size: 30, interval_ms: 1100, opacity: 0.6, show_src: false };
function timers(lens) {
  const { pending, tick } = fontTimers(lens);
  return () => pending.size ? tick() : undefined;
}

test('Lens receives imports during startup and cancels pre-import debounce without losing subtitles', async () => {
  let release;
  const writes = [];
  const lens = await start('lens', {}, {
    lens_get_prefs: () => new Promise(r => { release = r; }),
    lens_save_prefs: ({ expected, prefs }) => { writes.push({ expected, prefs }); return prefs; },
  });
  const tick = timers(lens);
  lens.emit('lens', { kind: 'source', id: 1, text: 'visible' });
  lens.id('b-bigger').click();
  lens.emit('lens-prefs', imported);
  release(initial);
  await flush();
  await tick();
  assert.equal(writes.length, 0);
  assert.equal(lens.id('b-op').textContent, '60%');
  assert.ok(lens.id('src').classList.contains('hidden'));
  assert.equal(lens.id('src').textContent, 'visible');
  lens.id('b-bigger').click();
  lens.id('b-src').click();
  await tick();
  assert.equal(writes.length, 1);
  assert.deepEqual(structuredClone(writes[0]), {
    expected: imported, prefs: { ...imported, font_size: 32, show_src: true },
  });
});

test('Lens serializes writes, rolls back failures and ignores obsolete replies', async () => {
  const writes = [];
  let release;
  const lens = await start('lens', {}, {
    lens_get_prefs: () => initial,
    lens_save_prefs: args => {
      writes.push(structuredClone(args));
      if (writes.length === 1) return new Promise(r => { release = r; });
      if (writes.length === 2) throw Error('write');
      return new Promise(r => { release = r; });
    },
  });
  const tick = timers(lens);
  lens.id('b-bigger').click();
  const first = tick();
  lens.id('b-src').click();
  await tick();
  assert.equal(writes.length, 1);
  release(writes[0].prefs);
  await first;
  await flush();
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[1].expected, writes[0].prefs);
  assert.equal(writes[1].prefs.show_src, false);
  assert.ok(!lens.id('src').classList.contains('hidden'));
  lens.id('b-op').click();
  const third = tick();
  lens.emit('lens-prefs', imported);
  release(writes[2].prefs);
  await third;
  assert.equal(lens.id('b-op').textContent, '60%');
  assert.ok(lens.id('src').classList.contains('hidden'));
});

test('Lens startup merges only the field edited before the first snapshot arrived', async () => {
  let release;
  let write;
  const lens = await start('lens', {}, {
    lens_get_prefs: () => new Promise(resolve => { release = resolve; }),
    lens_save_prefs: args => { write = structuredClone(args); return args.prefs; },
  });
  const tick = timers(lens);
  lens.id('b-bigger').click();
  await tick();
  assert.equal(write, undefined);
  release(imported);
  await flush();
  assert.deepEqual(write, {
    expected: imported, prefs: { ...imported, font_size: 24 },
  });
  assert.equal(lens.id('b-op').textContent, '60%');
  assert.ok(lens.id('src').classList.contains('hidden'));
});

test('Lens sends no save for a reverted edit or a clamped font size', async () => {
  let saves = 0;
  const lens = await start('lens', {}, {
    lens_get_prefs: () => initial,
    lens_save_prefs: ({ prefs }) => { saves++; return prefs; },
  });
  const tick = timers(lens);
  lens.id('b-bigger').click();
  lens.id('b-smaller').click();
  lens.id('b-src').click();
  lens.id('b-src').click();
  await tick();
  lens.emit('lens-prefs', { ...initial, font_size: 36 });
  lens.id('b-bigger').click();
  await tick();
  assert.equal(saves, 0);
});

function fontTimers(lens) {
  const pending = new Map();
  let scheduled = 0, now = 0, due;
  lens.window.performance = { now: () => now };
  lens.window.setTimeout = (fn, delay) => {
    assert.equal(pending.size, 0);
    assert.ok(Number.isInteger(delay) && delay > 0 && delay <= 350);
    due = now + delay;
    pending.set(++scheduled, fn);
    return scheduled;
  };
  lens.window.clearTimeout = id => pending.delete(id);
  return {
    pending,
    get scheduled() { return scheduled; },
    get due() { return pending.size ? due : undefined; },
    advance(ms) { now += ms; },
    tick() {
      assert.deepEqual([...pending.keys()], [scheduled]);
      now = Math.max(due, now);
      const fn = pending.get(scheduled);
      pending.delete(scheduled);
      return fn();
    },
  };
}

test('Lens shares a timer across font clicks and saves 350 ms after the last change', async () => {
  const writes = [];
  const lens = await start('lens', {}, {
    lens_get_prefs: () => initial,
    lens_save_prefs: args => { writes.push(structuredClone(args)); return args.prefs; },
  });
  const clock = fontTimers(lens);
  const bigger = lens.id('b-bigger');
  for (let i = 0; i < 4; i++) {
    if (i) clock.advance(50);
    bigger.click();
  }
  assert.equal(clock.scheduled, 1);
  assert.equal(clock.due, 350);
  await clock.tick();
  assert.equal(clock.due, 500);
  clock.advance(100);
  bigger.click();
  assert.equal(clock.due, 500);
  await clock.tick();
  assert.equal(clock.due, 800);
  assert.equal(writes.length, 0);
  await clock.tick();
  assert.equal(clock.pending.size, 0);
  assert.deepEqual(writes, [{ expected: initial, prefs: { ...initial, font_size: 32 } }]);
});

test('Lens drops deferred font deadlines on import and flushes late timers without a second wait', async () => {
  const writes = [];
  const lens = await start('lens', {}, {
    lens_get_prefs: () => initial,
    lens_save_prefs: args => { writes.push(structuredClone(args)); return args.prefs; },
  });
  const clock = fontTimers(lens);
  const bigger = lens.id('b-bigger');
  bigger.click();
  clock.advance(100);
  bigger.click();
  lens.emit('lens-prefs', imported);
  assert.equal(clock.pending.size, 0);
  bigger.click();
  assert.equal(clock.due, 450);
  clock.advance(20);
  lens.id('b-src').click();
  clock.advance(400);
  await clock.tick();
  assert.equal(clock.pending.size, 0);
  assert.equal(clock.scheduled, 2);
  assert.deepEqual(writes, [{
    expected: imported, prefs: { ...imported, font_size: 32, show_src: true },
  }]);
});

test('Lens keeps the last edit deadline through a save reply and cancels a rearmed timer on reversal', async () => {
  const writes = [];
  let finish;
  const lens = await start('lens', {}, {
    lens_get_prefs: () => initial,
    lens_save_prefs: args => {
      writes.push(structuredClone(args));
      return new Promise(resolve => { finish = () => resolve(args.prefs); });
    },
  });
  const clock = fontTimers(lens);
  const bigger = lens.id('b-bigger'), smaller = lens.id('b-smaller');
  bigger.click();
  const saving = clock.tick();
  bigger.click();
  clock.advance(12.25);
  bigger.click();
  finish();
  await saving;
  assert.equal(clock.due, 700);
  await clock.tick();
  // Round the fractional remainder up to avoid saving before 712.25 ms.
  assert.equal(clock.due, 713);
  smaller.click();
  smaller.click();
  assert.equal(clock.pending.size, 0);
  assert.deepEqual(writes, [{ expected: initial, prefs: { ...initial, font_size: 24 } }]);
});

test('Lens font bursts preview each step, cancel clean reversals and keep other edits', async () => {
  for (const ui_lang of locales) {
    const writes = [], styles = [], cached = [];
    const lens = await start('lens', { ui_lang }, {
      lens_get_prefs: () => initial,
      lens_save_prefs: args => { writes.push(structuredClone(args)); return args.prefs; },
    });
    const clock = fontTimers(lens);
    lens.window.localStorage.setItem = (key, value) => cached.push([key, value]);
    lens.document.documentElement.style.setProperty = (key, value) => styles.push([key, value]);
    const bigger = lens.id('b-bigger'), smaller = lens.id('b-smaller');
    assert.equal(lens.locale(), ui_lang);
    bigger.focus();
    bigger.click();
    smaller.click();
    assert.equal(clock.scheduled, 1);
    assert.equal(clock.pending.size, 0);
    assert.equal(lens.document.activeElement, bigger);
    assert.deepEqual(styles, [['--size', '24px'], ['--size', '22px']]);
    assert.deepEqual(cached, []);
    assert.deepEqual(writes, []);

    lens.id('b-src').click();
    bigger.click();
    smaller.click();
    await clock.tick();
    assert.deepEqual(writes, [{ expected: initial, prefs: { ...initial, show_src: false } }]);
    assert.deepEqual(cached, [['lens-src', '0']]);
  }
});

test('Lens previews every size on repeated round trips and cancels the final reversal', async () => {
  const sizes = [], writes = [];
  const lens = await start('lens', {}, {
    lens_get_prefs: () => ({ ...initial, font_size: 14 }),
    lens_save_prefs: ({ prefs }) => { writes.push(prefs); return prefs; },
  });
  const clock = fontTimers(lens);
  lens.document.documentElement.style.setProperty = (key, value) => {
    if (key === '--size') sizes.push(value);
  };
  for (const [low, high] of [[14, 36], [15, 35]]) {
    lens.emit('lens-prefs', { ...initial, font_size: low });
    for (let trip = 0; trip < 2; trip++) {
      sizes.length = 0;
      const expected = [];
      for (let size = low + 2; size <= high; size += 2) {
        lens.id('b-bigger').click();
        expected.push(size + 'px');
      }
      for (let size = high - 2; size >= low; size -= 2) {
        lens.id('b-smaller').click();
        expected.push(size + 'px');
      }
      assert.deepEqual(sizes, expected);
      assert.equal(clock.pending.size, 0);
    }
  }
  assert.deepEqual(writes, []);
});

test('Lens clamps odd imported sizes without postponing a pending save at either limit', async () => {
  const writes = [], styles = [];
  const lens = await start('lens', {}, {
    lens_get_prefs: () => initial,
    lens_save_prefs: args => { writes.push(structuredClone(args)); return args.prefs; },
  });
  const clock = fontTimers(lens);
  lens.document.documentElement.style.setProperty = (key, value) => styles.push([key, value]);
  for (const [from, to, button] of [[35, 36, 'b-bigger'], [15, 14, 'b-smaller']]) {
    const expected = { ...imported, font_size: from };
    lens.emit('lens-prefs', expected);
    styles.length = 0;
    const before = clock.scheduled;
    lens.id(button).click();
    lens.id(button).click();
    assert.equal(clock.scheduled, before + 1);
    assert.deepEqual(styles, [['--size', to + 'px']]);
    await clock.tick();
    assert.deepEqual(writes.splice(0), [{ expected, prefs: { ...expected, font_size: to } }]);
  }
});

test('Lens font reversals survive an unknown initial snapshot and an outstanding save', async () => {
  let load, finish;
  const writes = [];
  const lens = await start('lens', {}, {
    lens_get_prefs: () => new Promise(resolve => { load = resolve; }),
    lens_save_prefs: args => {
      writes.push(structuredClone(args));
      if (writes.length === 1) return new Promise(resolve => { finish = () => resolve(args.prefs); });
      return args.prefs;
    },
  });
  const tick = timers(lens);
  const bigger = lens.id('b-bigger'), smaller = lens.id('b-smaller');
  bigger.click();
  smaller.click();
  await tick();
  load(imported);
  await flush();
  const first = { ...imported, font_size: 22 };
  assert.deepEqual(writes, [{ expected: imported, prefs: first }]);
  // The old confirmed value (30) is still on the server until the first reply.
  for (let i = 0; i < 4; i++) bigger.click();
  await tick();
  assert.equal(writes.length, 1);
  finish();
  await flush();
  assert.deepEqual(writes[1], { expected: first, prefs: imported });
  assert.equal(writes.length, 2);
});

test('Lens cancels a pending font timer when startup or a save confirms the entire preview', async () => {
  for (const ui_lang of locales) {
    let load, finish;
    const writes = [];
    const lens = await start('lens', { ui_lang }, {
      lens_get_prefs: () => new Promise(resolve => { load = resolve; }),
      lens_save_prefs: args => {
        writes.push(structuredClone(args));
        return new Promise(resolve => { finish = resolve; });
      },
    });
    const bigger = lens.id('b-bigger'), smaller = lens.id('b-smaller');
    const { pending, tick } = fontTimers(lens);
    bigger.focus();
    bigger.click();
    const loaded = { ...imported, font_size: 24 };
    load(loaded);
    await flush();
    assert.equal(pending.size, 0);
    assert.equal(writes.length, 0);
    assert.ok(lens.id('src').classList.contains('hidden'));

    bigger.click();
    const saving = tick();
    bigger.click();
    smaller.click();
    assert.equal(pending.size, 1);
    const confirmed = { ...loaded, font_size: 26 };
    finish(confirmed);
    await saving;
    assert.equal(pending.size, 0);
    assert.equal(lens.document.activeElement, bigger);
    assert.deepEqual(writes, [{ expected: loaded, prefs: confirmed }]);

    // A matching font alone cannot cancel a newer opacity edit.
    bigger.click();
    const second = tick();
    lens.id('b-op').click();
    bigger.click();
    smaller.click();
    const updated = { ...confirmed, font_size: 28 };
    finish(updated);
    await second;
    const third = tick();
    const prefs = { ...updated, opacity: 0.45 };
    assert.deepEqual(writes[2], { expected: updated, prefs });
    finish(prefs);
    await third;
    assert.equal(pending.size, 0);
    assert.equal(writes.length, 3);
  }
});

test('Lens settles newer font edits against an import even when an obsolete save replies last', async () => {
  for (const revert of [true, false]) {
    let finish;
    const writes = [];
    const lens = await start('lens', {}, {
      lens_get_prefs: () => initial,
      lens_save_prefs: args => {
        writes.push(structuredClone(args));
        if (writes.length === 1) return new Promise(resolve => { finish = () => resolve(args.prefs); });
        return args.prefs;
      },
    });
    const clock = fontTimers(lens);
    const bigger = lens.id('b-bigger');
    bigger.click();
    const saving = clock.tick();
    lens.emit('lens-prefs', imported);
    bigger.click();
    if (revert) lens.id('b-smaller').click();
    finish();
    await saving;
    assert.equal(writes.length, 1);
    if (revert) {
      assert.equal(clock.pending.size, 0);
    } else {
      await clock.tick();
      assert.deepEqual(writes[1], { expected: imported, prefs: { ...imported, font_size: 32 } });
    }
  }
});

test('Lens compares reversals against the completed write and works without a startup cache', async () => {
  for (const fail of [false, true]) {
    let finish;
    const writes = [];
    const unavailable = () => { throw Error('unavailable'); };
    const lens = await start('lens', {}, {
      lens_get_prefs: () => initial,
      lens_save_prefs: ({ expected, prefs }) => {
        writes.push([expected.show_src, prefs.show_src]);
        if (writes.length > 1) return prefs;
        return new Promise((resolve, reject) => {
          finish = () => fail ? reject(Error('write')) : resolve(prefs);
        });
      },
    }, undefined, undefined, { localStorage: { getItem: unavailable, setItem: unavailable } });
    const tick = timers(lens);
    lens.id('b-src').click();
    const first = tick();
    lens.id('b-src').click();
    await tick();
    finish();
    await first;
    await flush();
    assert.deepEqual(writes, fail ? [[true, false]] : [[true, false], [false, true]]);
    assert.ok(!lens.id('src').classList.contains('hidden'));
  }
});

test('Lens font saves retry failed cache writes and keep canonical storage strings', async () => {
  for (const ui_lang of locales) {
    const cached = { 'lens-size': '35', 'lens-src': '0', 'lens-op': '0.60' };
    const attempts = [];
    let confirmed = { ...imported, font_size: 35 };
    let failingKey = 'lens-op';
    const lens = await start('lens', { ui_lang }, {
      lens_get_prefs: () => confirmed,
      lens_save_prefs: ({ prefs }) => { confirmed = prefs; return prefs; },
    }, undefined, undefined, { localStorage: {
      getItem: key => cached[key],
      setItem(key, value) {
        attempts.push([key, value]);
        if (key === failingKey) throw Error('unavailable');
        cached[key] = value;
      },
    } });
    const clock = fontTimers(lens);
    assert.deepEqual(attempts.splice(0), [['lens-op', '0.6']]);
    assert.equal(cached['lens-op'], '0.60');
    failingKey = 'lens-size';
    lens.id('b-bigger').click();
    assert.deepEqual(attempts, []);
    await clock.tick();
    assert.equal(confirmed.font_size, 36);
    assert.deepEqual(attempts.splice(0), [['lens-size', '36'], ['lens-op', '0.6']]);
    assert.equal(cached['lens-size'], '35');

    failingKey = null;
    lens.emit('lens-prefs', confirmed);
    lens.emit('lens-prefs', confirmed);
    assert.deepEqual(attempts.splice(0), [['lens-size', '36']]);
    lens.id('b-smaller').click();
    await clock.tick();
    assert.deepEqual(attempts, [['lens-size', '34']]);
    assert.deepEqual(cached, { 'lens-size': '34', 'lens-src': '0', 'lens-op': '0.6' });
  }
});

test('Lens applies only changed appearance fields and caches confirmed values during pending edits', async () => {
  let release;
  const writes = [], styles = [];
  const cached = { 'lens-size': '22', 'lens-src': '1', 'lens-op': '0.9' };
  const lens = await start('lens', {}, {
    lens_get_prefs: () => initial,
    lens_save_prefs: ({ prefs }) => new Promise(resolve => { release = (actual = prefs) => resolve(actual); }),
  }, undefined, undefined, { localStorage: {
    getItem: key => cached[key],
    setItem: (key, value) => writes.push([key, value]),
  } });
  const tick = timers(lens);
  assert.deepEqual(writes, []);
  lens.document.documentElement.style.setProperty = (key, value) => styles.push([key, value]);
  lens.id('b-bigger').click();
  const saving = tick();
  lens.id('b-src').click();
  release();
  await saving;
  assert.deepEqual(writes, [['lens-size', '24']]);
  assert.deepEqual(styles, [['--size', '24px']]);
  assert.ok(lens.id('src').classList.contains('hidden'));
  const second = tick();
  release();
  await second;
  lens.emit('lens-prefs', { ...initial, font_size: 24, show_src: false, opacity: 0.6 });
  lens.emit('lens-prefs', { ...initial, font_size: 24, show_src: false, opacity: 0.6, interval_ms: 1500 });
  assert.deepEqual(writes, [['lens-size', '24'], ['lens-src', '0'], ['lens-op', '0.6']]);
  assert.deepEqual(styles, [['--size', '24px'], ['--op', '0.6']]);
  assert.equal(lens.id('b-op').textContent, '60%');
  // A concurrent import can win the backend snapshot check before its event arrives.
  lens.id('b-bigger').click();
  const conflict = tick();
  release(initial);
  await conflict;
  assert.equal(lens.id('b-op').textContent, '90%');
  assert.deepEqual(styles.slice(-2), [['--size', '22px'], ['--op', '0.9']]);
  assert.ok(!lens.id('src').classList.contains('hidden'));
});
