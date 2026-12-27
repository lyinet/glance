// Exercise the scripts used by Tauri without loading a user profile or external service.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { read, attrs, flush, start } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');
const i18n = require('../ui/lib/i18n.js');
const H = require('../ui/lib/helpers.js');
const pages = ['index', 'lens', 'selector'];

test('English HTML, three complete locales, matching named arguments and no missing keys', () => {
  assert.deepEqual(i18n.locales, ['en', 'zh-CN', 'zh-TW']);
  const keys = [...read('lib/messages.js').matchAll(/^    (\w+): \[/gm)].map(m => m[1]);
  assert.equal(keys.length, Object.keys(messages).length, 'duplicate key');
  const params = value => [...value.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();
  for (const [key, row] of Object.entries(messages)) {
    assert.equal(row.length, i18n.locales.length, key);
    for (const value of row) {
      assert.ok(value.trim(), key);
      assert.deepEqual(params(value), params(row[0]), key);
    }
  }
  const used = new Set();
  for (const name of pages) {
    const html = read(name + '.html');
    assert.match(html, /<html lang="en">/);
    const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map(m => m[1]);
    if (name === 'index') assert.equal(scripts.shift(), 'lib/theme.js');
    assert.deepEqual(scripts.slice(0, 2), ['lib/messages.js', 'lib/i18n.js']);
    for (const file of scripts.slice(1)) {
      for (const [, key] of read(file).matchAll(/\bmsg\('(\w+)'/g)) used.add(key);
    }
    for (const [, tag, content] of html.matchAll(/<([a-z]\w*\s[^>]+)>([^<]*)/g)) {
      const a = attrs(tag);
      for (const attr of ['title', 'aria-label', 'alt', 'placeholder']) {
        if (a[attr] && /[a-z]/i.test(a[attr])) assert.ok(a['data-i18n-' + attr], a.id || attr);
      }
      for (const [mark, key] of Object.entries(a)) {
        if (!mark.startsWith('data-i18n')) continue;
        used.add(key);
        const text = mark === 'data-i18n' ? content.trim() : a[mark.slice(10)];
        assert.equal(text?.replaceAll('&amp;', '&'), messages[key]?.[0], key);
      }
    }
  }
  for (const key of used) assert.ok(Object.hasOwn(messages, key), key);
  const select = read('index.html').match(/<select name="ui_lang"[^>]*>([\s\S]*?)<\/select>/)[1];
  assert.deepEqual([...select.matchAll(/value="([^"]+)"/g)].map(m => m[1]), i18n.locales);
  assert.doesNotMatch(select, /\bselected\b/);
});

test('locale fallback, dynamic labels, validation and literal interpolation', (t) => {
  t.after(() => i18n.apply('en'));
  for (const code of [undefined, '', 'auto', 'zh-HK', 'toString', null, 3]) {
    i18n.apply(code);
    assert.equal(i18n.locale, 'en');
    assert.equal(H.ago(30, 40), 'Just now');
    assert.equal(H.formatIntervalDays(1), '1 day');
    assert.equal(H.formatIntervalDays(3), '3 days');
  }
  const name = 'x $& {name} <tag>';
  assert.equal(i18n.msg('switched', { name }), 'Switched to “' + name + '”');
  assert.equal(i18n.errorText('剪贴板里没有文字'), 'No text on the clipboard.');
  assert.match(i18n.errorText('请求太频繁或额度不足（429）'), /429/);
  for (const [i, lang] of i18n.locales.entries()) {
    i18n.apply(lang);
    assert.equal(H.ago(0, 20), messages.now[i]);
    assert.equal(H.ECHO_GRADES[2].label, messages.good[i]);
    assert.equal(H.echoModeLabel('recall'), messages.recall[i]);
    assert.equal(H.screenPermissionStatus(true).label, messages.granted[i]);
    assert.equal(H.validateSettings({ base_url: '' }), messages.missingUrl[i]);
    assert.equal(H.endpointUrlError('http://example.invalid', false), messages.remoteHttp[i]);
    assert.equal(H.endpointUrlError('http://example.invalid', true), null);
    assert.equal(i18n.errorText('没有识别到文字。'), messages.noText[i]);
  }
});

test('lens waits for the listener and drops buffered text on line or region changes', async () => {
  let ready;
  const listening = new Promise(resolve => { ready = resolve; });
  const starts = [];
  const lens = await start('lens', {}, {
    lens_ready: ({ session }) => starts.push(session),
  }, listening);
  assert.deepEqual(starts, []);
  ready();
  await flush();
  assert.deepEqual(starts, [42]);
  const send = (kind, id, text) => lens.emit('lens', { kind, id, text });
  send('source', 1, 'One');
  send('delta', 1, 'stale');
  send('source', 2, 'Two');
  send('delta', 1, 'late');
  send('delta', 2, 'new');
  send('done', 2);
  assert.equal(lens.id('tr').textContent, 'new');
  send('delta', 2, 'buffered');
  send('listening');
  send('done', 2);
  assert.equal(lens.id('tr').textContent, 'Translations appear here when subtitles are detected.');
});

test('lens startup failure follows the interface language', async () => {
  const lens = await start('lens', {}, { lens_ready: () => { throw new Error(); } });
  assert.match(lens.id('tr').textContent, /Couldn’t start/);
  lens.emit('ui-language', 'zh-CN');
  assert.match(lens.id('tr').textContent, /字幕镜启动失败/);
  lens.emit('ui-language', 'zh-TW');
  assert.match(lens.id('tr').textContent, /字幕鏡啟動失敗/);
});

test('subtitle errors discard queued text and cannot overwrite a newer line or region', async () => {
  const lens = await start('lens', {});
  const send = (kind, id, text) => lens.emit('lens', { kind, id, text, message: text });
  send('source', 1, 'First');
  send('delta', 1, 'partial');
  send('error', 1, 'translationUnavailable');
  send('delta', 1, 'late');
  lens.renderFrame();
  assert.equal(lens.id('src').textContent, 'First');
  assert.equal(lens.id('tr').textContent, '⚠︎ ' + messages.translationUnavailable[0]);
  lens.emit('ui-language', 'zh-TW');
  assert.equal(lens.id('tr').textContent, '⚠︎ ' + messages.translationUnavailable[2]);
  send('source', 2, 'Second');
  send('delta', 2, '完整');
  send('error', 1, 'translationIncomplete');
  send('done', 2);
  assert.equal(lens.id('tr').textContent, '完整');
  send('listening', 3);
  send('source', 2, 'Old region');
  send('error', 2, 'translationUnavailable');
  lens.renderFrame();
  assert.equal(lens.id('src').textContent, '');
  assert.equal(lens.id('tr').textContent, messages.waiting[2]);
});

test('local history can finish before the retranslate command resolves', async () => {
  let resolve;
  const main = await start('index', config(), {
    retranslate: () => new Promise(done => { resolve = done; }),
  });
  const emit = (payload) => main.emit('glance', payload);
  emit({ kind: 'source', id: 1, text: 'Original', mode: 'translate' });
  main.id('btn-retranslate').onclick();
  emit({ kind: 'retranslating', id: 2 });
  emit({ kind: 'delta', id: 2, text: '保存的译文' });
  emit({ kind: 'done', id: 2, cached: true, fromHistory: true });
  assert.equal(main.id('status').textContent, messages.fromHistory[0]);
  assert.equal(main.id('translation').textContent, '保存的译文');
  assert.equal(main.id('btn-copy').disabled, false);
  await main.emit('open-settings');
  main.id('ui-lang').value = 'zh-CN';
  await main.save();
  assert.equal(main.id('status').textContent, messages.fromHistory[1]);
  emit({ kind: 'source', id: 3, text: 'Next', mode: 'translate' });
  resolve(2);
  await flush();
  emit({ kind: 'error', id: 2, message: 'translationUnavailable' });
  emit({ kind: 'delta', id: 3, text: 'New' });
  emit({ kind: 'done', id: 3, cached: false, ms: 12 });
  assert.equal(main.id('translation').textContent, 'New');
});

test('history export forwards the current search and shows the actual saved path', async () => {
  let args;
  const path = '/tmp/Glance-history-20261228-120000-2.csv';
  const main = await start('index', config(), {
    history_export: input => { args = input; return path; },
  });
  main.id('lex-search').value = 'Safari';
  await main.id('hist-export').onclick();
  assert.equal(args.query, 'Safari');
  assert.equal(args.filter, 'all');
  assert.equal(main.id('lex-stats').textContent, messages.exported[0].replace('{path}', path));
});

test('history export errors use the current interface language', async () => {
  for (const [i, ui_lang] of i18n.locales.entries()) {
    let error;
    const main = await start('index', { ...config(), ui_lang }, {
      history_export: () => Promise.reject(error),
    });
    for (const [reason, key] of [
      ['missingHome', 'missingHome'],
      ['找不到用户目录', 'missingHome'],
      ['historyExportFailed', 'historyExportFailed'],
    ]) {
      error = reason;
      await main.id('hist-export').onclick();
      assert.equal(main.id('lex-stats').textContent, messages[key][i], ui_lang);
    }
  }
});

test('an offline miss keeps the source and discards rendered and queued partial results', async () => {
  for (const [i, ui_lang] of i18n.locales.entries()) {
    const main = await start('index', { ...config(), ui_lang });
    const emit = (kind, text) => main.emit('glance', { kind, id: 7, text, message: text, mode: 'translate' });
    emit('source', 'Still here');
    emit('delta', 'first');
    main.renderFrame();
    assert.equal(main.id('translation').textContent, 'first');
    emit('delta', 'second');
    emit('error', 'translationUnavailable');
    emit('delta', 'late');
    emit('done');
    main.renderFrame();
    assert.equal(main.id('source').value, 'Still here');
    assert.equal(main.id('translation').textContent, '');
    assert.equal(main.id('error').textContent, messages.translationUnavailable[i]);
    assert.equal(main.id('btn-copy').disabled, true);
    assert.equal(main.id('skeleton').hidden, true);
    emit('error', 'translationIncomplete');
    assert.equal(main.id('error').textContent, messages.translationIncomplete[i]);
  }
});

function config() {
  const profile = { id: 'default', name: 'Default profile', model: 'example',
    base_url: 'http://localhost:1234', temperature: 0.2 };
  return {
    ...profile, profiles: [profile], active_profile_id: profile.id, translation_style: 'balanced',
    target_lang: 'ja', ocr_languages: ['en-US', 'de-DE'], lens_interval_ms: 800,
    hotkey_capture: 'CommandOrControl+Shift+1', history_limit: 200,
  };
}

test('a first launch and a legacy config use English, Save persists, Cancel and errors do not', async () => {
  const state = config();
  let main = await start('index', state);
  assert.equal(main.locale(), 'en');
  await main.emit('open-settings');
  assert.equal(main.id('ui-lang').value, 'en');
  main.id('ui-lang').value = 'zh-TW';
  main.id('btn-cancel').onclick();
  assert.equal(main.locale(), 'en');
  assert.equal(state.ui_lang, undefined);
  await main.emit('open-settings');
  assert.equal(main.id('ui-lang').value, 'en');
  for (const [locale, settings, hint] of [
    ['zh-CN', '设置', '搜索'], ['zh-TW', '設定', '搜尋'], ['en', 'Settings', 'Search'],
  ]) {
    main.id('ui-lang').value = locale;
    await main.save();
    assert.equal(state.ui_lang, locale);
    assert.equal(main.locale(), locale);
    assert.equal(main.id('btn-settings')['aria-label'], settings);
    assert.equal(main.id('lex-search').placeholder, hint);
    assert.equal(state.target_lang, 'ja');
    assert.deepEqual(state.ocr_languages, ['en-US', 'de-DE']);
    main = await start('index', state);
    assert.equal(main.locale(), locale);
    await main.emit('open-settings');
    assert.equal(main.id('ui-lang').value, locale);
    assert.equal(main.id('btn-settings').title, settings + ' ⌘,');
  }
  const failed = await start('index', state, { save_config: () => { throw Error('write failed'); } });
  await failed.emit('open-settings');
  failed.id('ui-lang').value = 'zh-CN';
  await failed.save();
  assert.equal(failed.locale(), 'en');
  assert.equal(state.ui_lang, 'en');
  assert.match(failed.id('settings-msg').textContent, /write failed/);
});

test('live subtitle changes preserve the translated line and paused controls', async () => {
  const lens = await start('lens', { ui_lang: 'zh-TW' });
  assert.equal(lens.locale(), 'zh-TW');
  lens.emit('lens', { kind: 'listening', app: 'Example' });
  assert.equal(lens.id('live-text').textContent, '正在聽 Example');
  lens.emit('lens', { kind: 'source', id: 1, text: 'Example' });
  lens.emit('lens', { kind: 'delta', id: 1, text: 'Original line' });
  lens.emit('lens', { kind: 'done', id: 1 });
  lens.id('b-pause').onclick();
  lens.emit('ui-language', 'en');
  assert.equal(lens.id('tr').textContent, 'Original line');
  assert.equal(lens.id('live-text').textContent, 'Paused');
  assert.equal(lens.id('b-pause')['aria-label'], 'Resume Subtitle Lens');
});

test('a new language event wins over a stale selector startup response', async () => {
  let resolve;
  const pending = new Promise(done => { resolve = done; });
  const selector = await start('selector', {}, { get_ui_lang: () => pending });
  selector.emit('ui-language', 'zh-TW');
  resolve('en');
  await flush();
  assert.equal(selector.locale(), 'zh-TW');
  assert.equal(selector.id('hint-title').textContent, '重新框選字幕區域');
  assert.match(selector.id('hint-sub').textContent, /Tab 切換螢幕 · Esc 取消/);
  selector.emit('ui-language', 'zh-CN');
  assert.equal(selector.id('hint-title').textContent, '重新框选字幕区域');
});

test('switching languages relabels active results and permission errors without editing content', async () => {
  const state = config();
  const main = await start('index', state);
  main.emit('glance', { kind: 'source', id: 1, text: 'An example', app: 'Reader', mode: 'dict', ocrMs: 25 });
  main.emit('glance', { kind: 'delta', id: 1, text: '保持原文 {count}' });
  main.emit('glance', { kind: 'done', id: 1, cached: true });
  assert.equal(main.id('status').textContent, 'OCR 25 ms · Cache hit');
  await main.emit('open-settings');
  main.id('ui-lang').value = 'zh-TW';
  await main.save();
  assert.equal(main.id('status').textContent, '辨識 25 ms · 快取命中');
  assert.equal(main.id('chip').textContent, '詞典');
  assert.equal(main.id('translation').textContent, '保持原文 {count}');
  assert.equal(main.id('source').value, 'An example');
  main.emit('glance', { kind: 'error', id: 2, message: '尚未获得「屏幕录制」权限' });
  assert.equal(main.id('error').textContent, messages.permissionHelp[2]);
  assert.equal(main.id('error-perm-actions').hidden, false);
  await main.emit('open-settings');
  main.id('ui-lang').value = 'en';
  await main.save();
  assert.equal(main.id('error').textContent, messages.permissionHelp[0]);
  assert.equal(main.id('error-perm-actions').hidden, false);
});

test('validation protects unsaved language, and explicit OCR changes remain available', async () => {
  const state = config();
  state.ui_lang = 'zh-CN';
  const main = await start('index', state);
  await main.emit('open-settings');
  main.id('ui-lang').value = 'en';
  main.form.elements.base_url.value = 'http://example.invalid';
  main.form.elements.allow_insecure_http.checked = false;
  await main.save();
  assert.equal(main.id('settings-msg').textContent, messages.remoteHttp[1]);
  assert.equal(state.ui_lang, 'zh-CN');
  assert.equal(main.locale(), 'zh-CN');
  main.form.elements.allow_insecure_http.checked = true;
  main.form.elements.ocr_languages.value = 'fr-FR';
  main.form.elements.target_lang.value = 'auto';
  await main.save();
  assert.equal(state.ui_lang, 'en');
  assert.deepEqual(state.ocr_languages, ['fr-FR']);
  assert.equal(state.target_lang, 'auto');
});

test('offline dictionary loads, reloads and reports a local hit in each locale', async () => {
  for (const [i, lang] of i18n.locales.entries()) {
    const calls = [];
    let folder = 0;
    const cfg = { ...config(), ui_lang: lang, offline_dictionary_only: false };
    const main = await start('index', cfg, {
      dictionary_status: ({ reload }) => {
        calls.push(reload);
        return reload ? { kind: 'ready', count: 420 } : { kind: 'missing' };
      },
      open_dictionary_dir: () => { folder++; },
    });
    assert.deepEqual(calls, []);
    await main.emit('open-settings');
    await flush();
    const status = main.id('dictionary-status');
    assert.equal(status.textContent, messages.dictionaryMissing[i]);
    await main.id('btn-dictionary-folder').onclick();
    assert.equal(folder, 1);
    await main.id('btn-dictionary-reload').onclick();
    assert.deepEqual(calls, [false, true]);
    assert.equal(status.textContent, messages.dictionaryReady[i].replace('{count}', '420'));
    const only = main.form.elements.offline_dictionary_only;
    assert.equal(only.checked, false);
    only.checked = true;
    await main.save();
    only.checked = false;
    await main.emit('open-settings');
    assert.equal(only.checked, true);
    const emit = payload => main.emit('glance', payload);
    emit({ kind: 'source', id: 2, text: 'sky', mode: 'dict' });
    emit({ kind: 'delta', id: 2, text: 'sky\n<plain text>' });
    emit({ kind: 'done', id: 2, fromDictionary: true, cached: false, ms: 0 });
    assert.equal(main.id('status').textContent, messages.offlineDictionary[i]);
    assert.equal(main.id('status').title, 'dictionary.tsv');
    assert.equal(main.id('translation').textContent, 'sky\n<plain text>');
    assert.equal(main.id('btn-copy').disabled, false);
    for (const message of ['dictionaryMiss', 'dictionaryMissing', 'dictionaryInvalid']) {
      emit({ kind: 'source', id: 3, text: 'unlisted', mode: 'dict' });
      emit({ kind: 'error', id: 3, message });
      assert.equal(main.id('error').textContent, messages[message][i]);
      assert.notEqual(main.id('status').title, 'dictionary.tsv');
      assert.equal(main.id('source').value, 'unlisted');
      assert.equal(main.id('btn-copy').disabled, true);
    }
  }
});

test('relabel a dictionary hit without substituting the active service or changing its text', async () => {
  const main = await start('index', config());
  main.emit('glance', { kind: 'source', id: 1, text: 'sky', mode: 'dict', ocrMs: 17 });
  main.emit('glance', { kind: 'delta', id: 1, text: 'sky\n天空' });
  main.emit('glance', { kind: 'done', id: 1, fromDictionary: true });
  assert.equal(main.id('status').textContent, 'OCR 17 ms · Offline dictionary');
  await main.emit('open-settings');
  main.id('ui-lang').value = 'zh-TW';
  await main.save();
  assert.equal(main.id('status').textContent, '辨識 17 ms · 離線詞典');
  assert.equal(main.id('status').title, 'dictionary.tsv');
  assert.equal(main.id('translation').textContent, 'sky\n天空');
});

test('pack status stays current across delayed replies, language changes and load failures', async () => {
  let pending;
  const responses = [
    () => new Promise(resolve => { pending = resolve; }),
    () => ({ kind: 'invalid', line: 22 }),
    () => ({ kind: 'empty' }),
    () => ({ kind: 'tooLarge' }),
    () => { throw new Error('untranslated detail'); },
  ];
  const main = await start('index', config(), {
    dictionary_status: () => responses.shift()(),
    open_dictionary_dir: () => { throw new Error('untranslated detail'); },
  });
  await main.emit('open-settings');
  const status = main.id('dictionary-status');
  const button = main.id('btn-dictionary-reload');
  assert.equal(button.disabled, true);
  await main.emit('open-settings');
  await flush();
  pending({ kind: 'ready', count: 1 });
  await flush();
  assert.equal(status.textContent, messages.dictionaryLine[0].replace('{line}', '22'));
  main.id('ui-lang').value = 'zh-TW';
  await main.save();
  assert.equal(status.textContent, messages.dictionaryLine[2].replace('{line}', '22'));
  for (const key of ['dictionaryEmpty', 'dictionaryTooLarge', 'dictionaryUnreadable']) {
    await button.onclick();
    assert.equal(status.textContent, messages[key][2]);
    assert.equal(button.disabled, false);
  }
  await main.id('btn-dictionary-folder').onclick();
  assert.equal(main.id('settings-msg').textContent, messages.dictionaryFolderError[2]);
});

test('all OCR estimates follow the interface language without changing the saved auto setting', async () => {
  const state = { ...config(), ocr_languages: ['auto'] };
  const main = await start('index', state);
  const names = {
    'en-US': 'english', 'zh-Hans': 'zhCN', 'zh-Hant': 'zhTW', 'ja-JP': 'japanese',
    'ko-KR': 'korean', 'fr-FR': 'french', 'de-DE': 'german', 'es-ES': 'spanish',
  };
  let id = 0;
  for (const [i, lang] of ['en', 'zh-CN', 'zh-TW'].entries()) {
    if (i) {
      await main.emit('open-settings');
      main.id('ui-lang').value = lang;
      await main.save();
      assert.deepEqual(state.ocr_languages, ['auto']);
      assert.equal(main.id('src-language').textContent, messages.detectedLanguage[i].replace('{language}', messages.spanish[i]));
    }
    for (const [detectedLanguage, key] of Object.entries(names)) {
      main.emit('glance', { kind: 'source', id: ++id, text: 'sample', mode: 'translate', ocrMs: 3, detectedLanguage });
      assert.equal(main.id('src-language').textContent, messages.detectedLanguage[i].replace('{language}', messages[key][i]));
    }
  }
});
