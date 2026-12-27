// All configuration, files, webviews and events in these tests are synthetic.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const { locales } = require('../ui/lib/i18n.js');
const messages = require('../ui/lib/messages.js');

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
async function open(current, handlers = {}) {
  const profile = { id: 'default', name: 'Default profile', model: 'local',
    base_url: 'http://localhost:1234', temperature: 0.2 };
  const state = { ...current, ...profile, profiles: [profile], active_profile_id: profile.id,
    hotkey_capture: 'CommandOrControl+Shift+1', history_limit: 200 };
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
    await main.choose();
    await id('settings-apply').click();
    assert.equal(applied, 1);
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

const initial = { font_size: 22, interval_ms: 800, opacity: 0.9, show_src: true };
const imported = { font_size: 30, interval_ms: 1100, opacity: 0.6, show_src: false };
function timers(lens) {
  let callback;
  lens.window.setTimeout = fn => { callback = fn; return 1; };
  lens.window.clearTimeout = () => { callback = undefined; };
  return () => { const fn = callback; callback = undefined; return fn?.(); };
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
