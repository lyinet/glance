const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');
const { locales } = require('../ui/lib/i18n.js');

async function setup(ui_lang, overrides = {}) {
  const calls = [];
  const profile = { id: 'default', name: 'Local', model: 'example', base_url: 'http://localhost', temperature: 0 };
  const page = await start('index', { ...profile, ui_lang, profiles: [profile], active_profile_id: profile.id }, {
    retranslate: args => { calls.push({ ...args }); return 1 + calls.length; }, ...overrides,
  });
  const event = (kind, id, props) => page.emit('glance', { kind, id, ...props });
  const source = (text = 'Read this sentence.', mode = 'translate', id = 1) =>
    event('source', id, { text, mode, app: 'Reader', ocrMs: 15, detectedLanguage: 'en-US' });
  const fail = (message, id = 1) => event('error', id, { message });
  return { ...page, calls, event, source, fail, retry: page.id('btn-err-retry') };
}

test('manual retry clears a failed stream, ignores old frames and runs only once in every locale', async () => {
  for (const [i, lang] of locales.entries()) {
    const { id, calls, source, event, fail, retry, renderFrame, document, keydown, locale } = await setup(i ? lang : undefined);
    assert.equal(locale(), lang);
    source();
    event('delta', 1, { text: 'partial' });
    event('delta', 1, { text: ' queued' });
    fail('translationUnavailable');
    assert.equal(id('error').textContent, messages.translationUnavailable[i]);
    assert.equal(retry.textContent, messages.retryRequest[i]);
    assert.equal(retry.hidden, false);
    assert.equal(id('btn-err-settings').hidden, true);
    assert.equal(calls.length, 0);
    keydown('Enter', { metaKey: true, isComposing: true });
    keydown('Enter', { metaKey: true, repeat: true });
    assert.equal(calls.length, 0);
    assert.equal(keydown('Enter', { metaKey: true }), true);
    retry.click();
    assert.deepEqual(calls, [{ text: 'Read this sentence.', mode: 'translate', context: null }]);
    assert.equal(document.activeElement, id('translation'));
    assert.equal(id('translation')['aria-busy'], 'true');
    event('delta', 1, { text: 'late' });
    fail('translationIncomplete');
    event('done', 1);
    renderFrame();
    assert.equal(id('error').hidden, true);
    assert.equal(id('skeleton').hidden, false);
    assert.equal(id('translation').textContent, '');
    event('retranslating', 2);
    event('delta', 2, { text: 'complete' });
    event('done', 2, { cached: true });
    await flush();
    assert.equal(id('translation').textContent, 'complete');
    assert.equal(id('translation')['aria-busy'], 'false');
    assert.equal(id('error').textContent, '');
    assert.equal(id('btn-copy').disabled, false);
    assert.equal(id('error-actions').hidden, true);
    assert.equal(id('source').value, 'Read this sentence.');
  }
});

test('offline interruption clears the cursor and queued tail without changing classes in every locale', async () => {
  for (const [column, lang] of locales.entries()) {
    const { id, source, event, fail, renderFrame, retry } = await setup(lang);
    const tr = id('translation');
    source();
    for (const method of ['add', 'remove', 'toggle']) {
      tr.classList[method] = () => assert.fail('unexpected translation class change');
    }
    for (const request of [1, 2]) {
      const delta = text => event('delta', request, { text });
      delta(' \n\u3000');
      renderFrame();
      assert.equal(tr.textContent, '');
      assert.equal(tr['aria-busy'], 'true');
      delta('東京');
      delta('駅');
      renderFrame();
      assert.equal(tr.textContent, ' \n\u3000東京駅');
      assert.equal(tr['aria-busy'], 'true');
      delta(' pending');
      const message = request === 1 ? 'translationUnavailable' : 'translationIncomplete';
      fail(message, request);
      assert.equal(tr.textContent, '');
      assert.equal(tr['aria-busy'], 'false');
      assert.equal(id('error').textContent, messages[message][column]);
      assert.equal(retry.hidden, false);
      delta(' late');
      event('done', request, { localText: 'late' });
      renderFrame();
      assert.equal(tr.textContent, '');
      assert.equal(tr['aria-busy'], 'false');
      if (request === 1) await retry.click();
    }
  }
});

test('a new request after failure keeps the cleared translation and resets recovery in every locale', async () => {
  for (const lang of locales) {
    const { id, event, source, fail, renderFrame, retry } = await setup(lang);
    const tr = id('translation');
    source();
    event('delta', 1, { text: '漢'.repeat(1364) });
    event('delta', 1, { text: ' pending' });
    fail('translationIncomplete');
    assert.equal(tr.textContent, '');
    const writes = [];
    for (const [node, key] of [[tr, 'textContent'], ...['copy', 'speak-translation', 'explain']
      .map(name => [id('btn-' + name), 'disabled'])]) {
      const original = node[key];
      Object.defineProperty(node, key, { get: () => original, set: () => writes.push(key) });
    }
    id('result').scrollTop = 60;
    source('Another sentence.', 'translate', 2);
    event('done', 1, { localText: 'late' });
    renderFrame();
    assert.deepEqual(writes, []);
    assert.equal(id('result').scrollTop, 0);
    assert.equal(id('source').value, 'Another sentence.');
    assert.equal(id('error').textContent, '');
    assert.equal(id('error').hidden, true);
    assert.equal(retry.hidden, true);
    assert.equal(tr['aria-busy'], 'true');
    assert.equal(id('skeleton').hidden, false);
  }
});

test('resubmitting a failed sentence retains its words but starts a fresh request in every locale', async () => {
  for (const [column, lang] of locales.entries()) {
    const { id, event, source, fail, renderFrame } = await setup(lang);
    const text = 'Tokyo station, Tokyo.';
    const view = id('source-view');
    source(text);
    const original = [...view.children];
    assert.equal(original.length, 3);
    event('collected', 1, { word: 'tokyo', isNew: true });
    event('delta', 1, { text: 'partial' });
    event('delta', 1, { text: ' pending' });
    fail('translationIncomplete');
    view.scrollTop = 42;
    event('source', 2, { text, mode: 'dict', app: 'Reader 2' });
    assert.equal(view.scrollTop, 0);
    assert.equal(id('src-app').textContent, 'Reader 2');
    assert.equal(id('collected').hidden, true);
    assert.equal(id('status').textContent, messages.lookingUp[column]);
    assert.deepEqual(view.children.map(node => node.wordStart), [0, 6, 15]);
    assert.deepEqual(view.children.map(node => node.className), ['w known', 'w', 'w known']);
    original.forEach((node, i) => assert.equal(view.children[i], node));
    fail('dictionaryMiss', 2);
    source(text, 'translate', 3);
    assert.equal(view.firstElementChild, original[0]);
    event('done', 2, { localText: 'late' });
    renderFrame();
    assert.equal(id('translation').textContent, '');
    event('done', 3, { cached: true, fromHistory: true, localText: ' 新しい訳 ' });
    assert.equal(id('translation').textContent, ' 新しい訳 ');
    assert.equal(id('btn-copy').disabled, false);
    assert.equal(id('btn-speak-translation').disabled, false);
    assert.equal(id('error').hidden, true);
  }
});

test('resubmitting plain text after failure keeps the card and updates OCR and request state', async () => {
  for (const [column, lang] of locales.entries()) {
    const { id, source, fail, event, renderFrame } = await setup(lang);
    const text = '漢'.repeat(1364) + '🌐';
    const view = id('source-view');
    source(text);
    fail('translationUnavailable');
    view.scrollTop = 80;
    const content = Object.getOwnPropertyDescriptor(view, 'textContent');
    Object.defineProperty(view, 'textContent', { set() { assert.fail('rewrote plain text'); } });
    event('source', 2, { mode: 'translate', text, app: 'Reader 2', ocrMs: 23, detectedLanguage: 'ja-JP' });
    Object.defineProperty(view, 'textContent', content);
    renderFrame();
    assert.equal(view.textContent, text);
    assert.equal(view.tabIndex, 0);
    assert.equal(view.scrollTop, 0);
    assert.equal(id('src-app').textContent, 'Reader 2');
    const time = messages.ocrTime[column].replace('{time}', '23 ms') + ' · ';
    assert.equal(id('status').textContent, time + messages.translating[column]);
    event('done', 1, { localText: 'late' });
    assert.equal(id('translation').textContent, '');
    event('done', 2, { cached: true, fromHistory: true, localText: ' 譯文 ' });
    assert.equal(id('status').textContent, time + messages.fromHistory[column]);
    assert.equal(id('translation').textContent, ' 譯文 ');
  }
});

test('resubmitting plain text still replaces focused, selected or changed content', async () => {
  for (const reason of ['selection', 'focus', 'change']) {
    const { id, source, fail, document, window } = await setup('en');
    const view = id('source-view');
    source('東京');
    fail('translationUnavailable');
    if (reason === 'selection') window.getSelection = () => ({ isCollapsed: false, anchorNode: view });
    if (reason === 'focus') document.activeElement = view;
    const writes = [];
    const { set } = Object.getOwnPropertyDescriptor(view, 'textContent');
    Object.defineProperty(view, 'textContent', { set(text) { writes.push(text); set.call(view, text); } });
    const next = reason === 'change' ? '京都' : '東京';
    source(next, 'translate', 2);
    assert.deepEqual(writes, [next], reason);
    assert.equal(view.textContent, next);
  }
});

test('another input in the failed mode leaves its visible chip and action untouched', async () => {
  for (const [column, lang] of locales.entries()) {
    const { id, source, fail, event } = await setup(lang);
    source('Tokyo', 'dict');
    fail('dictionaryMiss');
    for (const [name, key] of [['chip', 'hidden'], ['chip', 'textContent'], ['btn-mode', 'textContent']]) {
      const value = id(name)[key];
      Object.defineProperty(id(name), key, { get: () => value, set() { assert.fail(name + '.' + key); } });
    }
    event('source', 2, { mode: 'dict', text: 'Kyoto' });
    assert.equal(id('source-view').textContent, 'Kyoto');
    assert.equal(id('chip').hidden, false);
    assert.equal(id('chip').textContent, messages.dict[column]);
    assert.equal(id('btn-mode').textContent, messages.toSentence[column]);
    assert.equal(id('status').textContent, messages.lookingUp[column]);
  }
});

test('a failed capture without a source reveals the mode again in the new language', async () => {
  const { id, source, fail, event, emit, save } = await setup('en');
  source('Tokyo', 'dict');
  event('recognizing', 2);
  fail('translationUnavailable', 2);
  assert.equal(id('chip').hidden, true);
  await emit('open-settings');
  id('ui-lang').value = 'zh-TW';
  await save();
  event('source', 3, { mode: 'dict', text: 'Kyoto' });
  assert.equal(id('chip').hidden, false);
  assert.equal(id('chip').textContent, messages.dict[2]);
  assert.equal(id('btn-mode').textContent, messages.toSentence[2]);
  assert.equal(id('status').textContent, messages.lookingUp[2]);
  fail('dictionaryMiss', 3);
  event('source', 4, { mode: 'translate', text: 'Kyoto' });
  assert.equal(id('chip').textContent, messages.translate[2]);
  assert.equal(id('btn-mode').textContent, messages.toDictionary[2]);
  assert.equal(id('status').textContent, messages.translating[2]);
});

test('a failed capture with pending word buttons schedules them again for the new request', async () => {
  const { id, source, fail, renderFrame } = await setup('en');
  const view = id('source-view');
  const text = 'Example '.repeat(64);
  source(text);
  renderFrame();
  fail('translationUnavailable');
  source(text, 'translate', 2);
  renderFrame();
  assert.equal(view.children.length, 0);
  renderFrame();
  assert.equal(view.children.length, 64);
});

test('selection, focus, a moved tab stop or changed text still rebuild a failed source', async () => {
  for (const reason of ['selection', 'focus', 'moved', 'change']) {
    const { id, source, fail, document, window } = await setup('en');
    const view = id('source-view');
    source('First second');
    fail('translationUnavailable');
    const first = view.firstElementChild;
    if (reason === 'selection') window.getSelection = () => ({ isCollapsed: false, anchorNode: first });
    if (reason === 'focus') document.activeElement = first;
    if (reason === 'moved') {
      view.lastElementChild.focus();
      assert.equal(first.tabIndex, -1);
      id('btn-err-retry').focus();
    }
    const text = reason === 'change' ? 'First Second' : 'First second';
    source(text, 'translate', 2);
    assert.notEqual(view.firstElementChild, first, reason);
    assert.equal(view.textContent, text);
    assert.deepEqual(view.children.map(node => node.tabIndex), [0, -1]);
  }
});

test('resending the saved sentence after a failed lookup reuses only its words in every locale', async () => {
  for (const [column, lang] of locales.entries()) {
    const { id, event, source, fail, calls } = await setup(lang);
    const sentence = id('source-view'), lookup = id('lookup-view');
    const text = 'Tokyo station, Tokyo.';
    source(text);
    event('done', 1, { cached: true, fromHistory: true, localText: 'Old result' });
    sentence.scrollTop = 37;
    const original = [...sentence.children];
    original[0].click();
    event('retranslating', 2);
    event('collected', 2, { word: 'tokyo', isNew: true });
    fail('dictionaryMiss', 2);
    assert.equal(sentence.hidden, true);
    assert.equal(lookup.textContent, 'Tokyo');
    assert.equal(original[0].className, 'w');

    event('source', 3, { text, mode: 'translate', app: 'New reader' });
    original.forEach((word, i) => assert.ok(sentence.children[i] === word, 'saved word ' + i));
    assert.deepEqual(sentence.children.map(word => word.className), ['w known', 'w', 'w known']);
    assert.equal(sentence.hidden, false);
    assert.equal(sentence.scrollTop, 0);
    assert.equal(lookup.hidden, true);
    assert.equal(lookup.textContent, '');
    assert.equal(id('btn-back').hidden, true);
    assert.equal(id('src-app').textContent, 'New reader');
    assert.equal(id('collected').hidden, true);
    assert.equal(id('status').textContent, messages.translating[column]);
    assert.equal(id('error').hidden, true);
    event('done', 2, { localText: 'Late result' });
    assert.equal(id('translation').textContent, '');
    event('done', 3, { cached: true, fromHistory: true, localText: 'New result' });
    assert.equal(id('translation').textContent, 'New result');
    original[1].click();
    assert.deepEqual(calls[1], { text: 'station', mode: 'dict', context: text });
  }
});

test('resending a failed lookup reuses moved word buttons but resets the only Tab stop in every locale', async () => {
  for (const lang of locales) {
    const { id, event, source, fail, calls, keydown, document } = await setup(lang);
    const sentence = id('source-view');
    const text = 'Tokyo station, Tokyo.';
    source(text);
    event('done', 1, { cached: true, fromHistory: true, localText: 'Old result' });
    const original = [...sentence.children];
    const stops = () => sentence.children.map(word => word.tabIndex);
    sentence.scrollTop = 37;
    original[0].focus();
    keydown('End');
    assert.deepEqual(stops(), [-1, -1, 0]);
    keydown('Enter');
    event('retranslating', 2);
    event('collected', 2, { word: 'tokyo', isNew: true });
    fail('dictionaryMiss', 2);

    source(text, 'translate', 3);
    original.forEach((word, i) => assert.ok(sentence.children[i] === word, 'moved word ' + i));
    assert.deepEqual(stops(), [0, -1, -1]);
    assert.deepEqual(original.map(word => word.className), ['w known', 'w', 'w known']);
    assert.equal(sentence.scrollTop, 0);
    assert.equal(sentence.contains(document.activeElement), false);
    assert.equal(id('btn-back').hidden, true);
    assert.equal(id('lookup-view').textContent, '');
    event('done', 2, { localText: 'Late result' });
    assert.equal(id('translation').textContent, '');

    // A subsequent lookup must remember its own stop and scroll position for Back.
    event('done', 3, { localText: 'New result' });
    sentence.scrollTop = 19;
    original[1].focus();
    assert.deepEqual(stops(), [-1, 0, -1]);
    keydown('Enter');
    assert.deepEqual(calls[1], { text: 'station', mode: 'dict', context: text });
    event('retranslating', 4);
    fail('dictionaryMiss', 4);
    id('btn-back').click();
    assert.equal(document.activeElement, original[1]);
    assert.deepEqual(stops(), [-1, 0, -1]);
    assert.equal(sentence.scrollTop, 19);
    assert.equal(id('translation').textContent, 'New result');
  }
});

test('Back keeps a moved Tab stop when the lookup did not take keyboard focus', async () => {
  const { id, source, event, fail, document } = await setup('en');
  source('First second third');
  const sentence = id('source-view');
  sentence.children[1].focus();
  id('translation').focus();
  // A pointer click on a span can leave focus outside the sentence.
  sentence.lastElementChild.click();
  event('retranslating', 2);
  fail('dictionaryMiss', 2);
  id('btn-back').click();
  assert.ok(document.activeElement === id('translation'));
  assert.deepEqual(sentence.children.map(word => word.tabIndex), [-1, 0, -1]);
});

test('a moved stop cannot bypass changed text, selection, focus or deferred capture guards', async () => {
  for (const reason of ['change', 'selection', 'focus', 'capture']) {
    const { id, event, source, fail, renderFrame, window } = await setup('en');
    const sentence = id('source-view');
    const text = reason === 'capture' ? 'Example '.repeat(64) : 'First second';
    event('source', 1, { text, mode: 'translate' });
    const first = sentence.firstElementChild;
    const target = sentence.lastElementChild;
    target.focus();
    target.click();
    event('retranslating', 2);
    fail('dictionaryMiss', 2);
    if (reason === 'selection') window.getSelection = () => ({ isCollapsed: false, anchorNode: sentence });
    if (reason === 'focus') target.focus();
    const next = reason === 'change' ? 'First Second' : text;
    source(next, 'translate', 3);
    assert.equal(sentence.textContent, next);
    assert.ok(sentence.firstElementChild !== first, reason);
    if (reason === 'capture') {
      renderFrame();
      assert.equal(sentence.children.length, 0);
      renderFrame();
      assert.equal(sentence.children.length, 64);
    }
    assert.equal(sentence.firstElementChild.tabIndex, 0);
    assert.equal(sentence.lastElementChild.tabIndex, -1);
  }
});

test('a failed lookup followed by the same word as a new source replaces the saved sentence', async () => {
  const { id, event, source, fail } = await setup('en');
  const sentence = id('source-view'), lookup = id('lookup-view');
  source('read this sentence');
  sentence.firstElementChild.click();
  event('retranslating', 2);
  fail('dictionaryMiss', 2);
  assert.equal(lookup.textContent, 'read');
  assert.equal(sentence.textContent, 'read this sentence');

  event('source', 3, { text: 'read', mode: 'dict' });
  assert.equal(id('btn-back').hidden, true);
  assert.equal(lookup.hidden, true);
  assert.equal(lookup.textContent, '');
  assert.equal(sentence.hidden, false);
  assert.equal(sentence.textContent, 'read');
  assert.equal(sentence.children.length, 1);
  assert.equal(sentence.firstElementChild.tabIndex, 0);
});

test('a repeated long capture after failure still defers word buttons for two frames', async () => {
  const { id, source, fail, renderFrame } = await setup('en');
  const view = id('source-view');
  const text = 'Example '.repeat(64);
  source(text);
  renderFrame();
  renderFrame();
  assert.equal(view.children.length, 64);
  fail('translationUnavailable');
  source(text, 'translate', 2);
  assert.equal(view.textContent, text);
  renderFrame();
  assert.equal(view.children.length, 0);
  renderFrame();
  assert.equal(view.children.length, 64);
});

test('a failure after a local result clears it without ending the busy state twice', async () => {
  for (const [column, lang] of locales.entries()) {
    const { source, event, fail, id, retry } = await setup(lang);
    source('Tokyo', 'dict');
    const tr = id('translation');
    event('done', 1, { localText: '東京', fromDictionary: true });
    assert.equal(tr['aria-busy'], 'false');
    Object.defineProperty(tr, 'aria-busy', {
      get: () => 'false', set: () => assert.fail('redundant busy state change'),
    });
    fail('dictionaryInvalid');
    assert.equal(tr.textContent, '');
    assert.equal(id('btn-copy').disabled, true);
    assert.equal(id('btn-speak-translation').disabled, true);
    assert.equal(id('error').textContent, messages.dictionaryInvalid[column]);
    assert.equal(id('btn-err-settings').hidden, false);
    assert.equal(retry.hidden, false);
    fail('dictionaryMiss');
    assert.equal(id('error').textContent, messages.dictionaryMiss[column]);
    assert.equal(id('btn-err-edit').hidden, false);
    assert.equal(retry.hidden, true);
  }
});

test('nine manual retries keep the source position and discard failed output in every locale', async () => {
  for (const [column, lang] of locales.entries()) {
    const { id, calls, source, event, fail, retry, renderFrame, keydown, document } = await setup(lang);
    const text = 'Read this sentence. '.repeat(40).trim();
    source(text);
    // Long OCR input is decorated on the second frame.
    renderFrame();
    renderFrame();
    const words = id('source-view'), translation = id('translation');
    const first = words.firstElementChild;
    assert.ok(first);
    words.scrollTop = 72;
    const rateLimit = '请求太频繁或额度不足（429），请稍后再试，或检查账户余额';
    const timeout = '服务端处理超时（408），请稍后再试';
    const idle = '流式响应静默超时（120s 无新数据）';
    const detail = '接口返回 401：{error} $& <b>sample</b>';
    const provider = '接口错误: ' + detail;
    const failures = [
      'translationUnavailable', '服务端错误（503）', 'translationIncomplete',
      'requestFailed', rateLimit, 'translationIncomplete', timeout, provider, idle,
    ];
    for (const [index, message] of failures.entries()) {
      const current = index + 1;
      if (index === 1) event('delta', current, { text: '  ' });
      if (message === timeout) {
        event('delta', current, { text: '  ' });
        renderFrame();
        assert.equal(translation.textContent, '');
        assert.equal(id('skeleton').hidden, false);
      }
      if (message === 'translationIncomplete' || message === provider || message === idle) {
        event('delta', current, { text: 'partial' });
        if (index === 5 || message === idle) {
          event('delta', current, { text: ' visible' });
          renderFrame();
          assert.equal(translation.textContent, 'partial visible');
        }
        event('delta', current, { text: ' queued' });
        if (message === provider) assert.equal(translation.textContent, 'partial');
      }
      fail(message, current);
      assert.equal(calls.length, index);
      assert.equal(translation.textContent, '');
      assert.equal(translation['aria-busy'], 'false');
      assert.equal(id('skeleton').hidden, true);
      assert.equal(retry.hidden, false);
      if (message === provider) {
        assert.equal(id('error').textContent, messages.providerError[column].replace('{error}', () => detail));
        for (const name of ['btn-err-settings', 'btn-err-edit', 'btn-err-capture', 'error-perm-actions']) {
          assert.equal(id(name).hidden, true);
        }
      }
      if (message === timeout || message === idle) {
        assert.equal(id('error').textContent, lang === 'zh-CN' ? message : messages.timeout[column]);
        assert.equal(id('btn-err-settings').hidden, true);
      }
      if (message === 'translationIncomplete') {
        assert.equal(id('error').textContent, messages.translationIncomplete[column]);
      }
      if (message === rateLimit) {
        assert.equal(id('error').textContent, lang === 'zh-CN' ? message : messages.rateLimit[column].replace('{status}', '429'));
        assert.equal(id('btn-err-settings').hidden, true);
      }
      if (index === 1) keydown('Enter', { metaKey: true });
      else retry.click();
      retry.click();
      assert.equal(calls.length, current);
      assert.deepEqual(calls[index], { text, mode: 'translate', context: null });
      assert.equal(words.scrollTop, 72);
      assert.ok(words.firstElementChild === first);
      assert.equal(id('status').textContent, messages.translating[column]);
      assert.equal(id('error').hidden, true);
      assert.equal(document.activeElement, translation);
      assert.equal(translation['aria-busy'], 'true');
      for (const name of ['copy', 'speak-translation', 'explain']) assert.equal(id('btn-' + name).disabled, true);
      event('delta', current, { text: 'late' });
      event('done', current, { localText: 'stale' });
      assert.equal(translation.textContent, '');
      event('retranslating', current + 1);
      fail('translationIncomplete', current);
    }
    const finalId = failures.length + 1;
    event('delta', finalId, { text: 'fresh' });
    event('delta', finalId, { text: ' result' });
    renderFrame();
    assert.equal(translation.textContent, 'fresh result');
    event('done', finalId);
    assert.equal(translation.textContent, 'fresh result');
    assert.equal(id('error').textContent, '');
    assert.equal(calls.length, failures.length);
    assert.equal(id('btn-copy').disabled, false);
    source('New input', 'translate', finalId + 1);
    assert.equal(words.scrollTop, 0);
  }
});

test('an active request can fail and retry without querying the result or alert visibility', async () => {
  const { source, event, fail, retry, calls, id } = await setup();
  source();
  const alertChanges = [];
  Object.defineProperty(id('result'), 'hidden', {
    get() { assert.fail('read result'); }, set() { assert.fail('changed result'); },
  });
  Object.defineProperty(id('error'), 'hidden', {
    get() { assert.fail('read alert'); }, set(value) { alertChanges.push(value); },
  });
  event('delta', 1, { text: 'partial' });
  fail('translationIncomplete');
  const response = retry.click();
  retry.click();
  assert.equal(calls.length, 1);
  await response;
  fail('', 2);
  await retry.click();
  assert.equal(calls.length, 2);
  event('done', 3, { localText: 'ok' });
  assert.deepEqual(alertChanges, [false, true, false, true]);
  assert.equal(id('translation').textContent, 'ok');
});

test('retry preserves word context, explanation mode and the original back target', async () => {
  for (const mode of ['dict', 'explain']) {
    const { calls, source, event, fail, id, retry } = await setup();
    source();
    event('delta', 1, { text: 'whole' });
    event('done', 1);
    if (mode === 'dict') id('source-view').children[1].click();
    else id('btn-explain').click();
    event('retranslating', 2);
    fail('translationIncomplete', 2);
    await retry.click();
    assert.equal(calls[0].mode, mode);
    if (mode === 'dict') assert.match(calls[0].context, /Read this sentence/);
    assert.deepEqual(calls[1], calls[0]);
    id('btn-back').click();
    fail('translationUnavailable', 3);
    assert.equal(id('translation').textContent, 'whole');
    assert.equal(id('error').hidden, true);
  }
});

test('an early failure and retry do not rewrite the translation or mode labels', async () => {
  const { source, id, fail, retry, calls } = await setup();
  source('Example', 'dict');
  for (const name of ['translation', 'chip', 'btn-mode']) {
    Object.defineProperty(id(name), 'textContent', { set() { assert.fail(name); } });
  }
  fail('translationUnavailable');
  await retry.click();
  assert.deepEqual(calls, [{ text: 'Example', mode: 'dict', context: null }]);
});

test('a connection failure and retry leave unrelated controls and hidden badges untouched', async () => {
  const { source, fail, id, retry } = await setup();
  source();
  for (const name of ['btn-err-edit', 'btn-err-settings', 'btn-err-capture', 'source-box']) {
    Object.defineProperty(id(name), 'hidden', { get: () => assert.fail(name), set: () => assert.fail(name) });
  }
  Object.defineProperty(id('error-perm-actions'), 'hidden', {
    get: () => assert.fail('read permission actions'), set: () => assert.fail('permission actions'),
  });
  fail('translationUnavailable');
  assert.equal(retry.hidden, false);
  assert.equal(id('error-actions').hidden, false);
  for (const name of ['collected', 'hits']) {
    assert.equal(id(name).hidden, true);
    Object.defineProperty(id(name), 'hidden', {
      get: () => assert.fail('read ' + name), set: () => assert.fail('changed ' + name),
    });
  }
  await retry.click();
  assert.equal(retry.hidden, true);
  assert.equal(id('error-actions').hidden, true);
});

test('empty and replacement failures block late output and reconcile controls without a new source', async () => {
  for (const [column, lang] of locales.entries()) {
    const { id, source, fail, retry, event, renderFrame } = await setup(lang);
    source('Tokyo', 'dict');
    event('delta', 1, { text: 'partial' });
    event('delta', 1, { text: ' pending' });
    fail('');
    event('delta', 1, { text: 'late' });
    event('done', 1, { cached: true, localText: 'stale' });
    renderFrame();
    assert.equal(id('error').hidden, false);
    assert.equal(id('translation').textContent, '');
    assert.equal(id('btn-copy').disabled, true);
    assert.equal(retry.hidden, false);
    fail('没有识别到文字');
    assert.equal(id('error-perm-actions').hidden, false);
    assert.equal(id('btn-err-capture').hidden, false);
    assert.equal(retry.hidden, true);
    fail('dictionaryMissing');
    assert.equal(id('error-perm-actions').hidden, true);
    assert.equal(id('btn-err-capture').hidden, true);
    assert.equal(id('btn-err-settings').hidden, false);
    assert.equal(retry.hidden, false);
    await retry.click();
    fail('translationIncomplete', 2);
    assert.equal(id('error').textContent, messages.translationIncomplete[column]);
    assert.equal(id('btn-err-settings').hidden, true);
    assert.equal(retry.hidden, false);
    await retry.click();
    event('done', 3, { localText: 'Complete', cached: true, fromHistory: true });
    assert.equal(id('status').textContent, messages.fromHistory[column]);
    assert.equal(id('error').textContent, '');
    assert.equal(id('translation').textContent, 'Complete');
  }
});

test('retry clears a visible collection notice and retains hits only for explanations', async () => {
  for (const mode of ['translate', 'explain']) {
    const { source, event, fail, id, retry, calls } = await setup();
    source('Read this sentence.', mode);
    event('hits', 1, { hits: [{ word: 'read', gloss: 'example', encounters: 1 }] });
    event('collected', 1, { word: 'read', isNew: true });
    fail('translationUnavailable');
    assert.equal(id('collected').hidden, false);
    assert.equal(id('hits').hidden, false);
    await retry.click();
    assert.equal(id('collected').hidden, true);
    assert.equal(id('hits').hidden, mode !== 'explain');
    event('collected', 2, { word: 'read', isNew: false, encounters: 4 });
    assert.equal(id('collected').hidden, false);
    fail('translationIncomplete', 2);
    await retry.click();
    assert.equal(id('collected').hidden, true);
    assert.equal(id('hits').hidden, mode !== 'explain');
    assert.equal(calls.length, 2);
    source('Next sentence', 'translate', 4);
    assert.equal(id('hits').hidden, true);
  }
});

test('retry, recapture and editing never reveal a previous recovery button in any locale', async () => {
  for (const [i, lang] of locales.entries()) {
    const { id, source, fail, retry, event } = await setup(lang);
    const actions = (primary, canRetry, permission = false) => {
      for (const name of ['settings', 'capture', 'edit']) {
        assert.equal(id('btn-err-' + name).hidden, primary !== name, name);
      }
      assert.equal(id('error-perm-actions').hidden, !permission);
      assert.equal(retry.hidden, !canRetry);
      assert.equal(id('error-actions').hidden, !primary && !canRetry);
    };
    source('Tokyo', 'dict');
    fail('dictionaryMissing');
    actions('settings', true);
    await retry.click();
    fail('dictionaryInvalid', 2);
    actions('settings', true);
    assert.equal(id('error').textContent, messages.dictionaryInvalid[i]);
    event('recognizing', 3);
    fail('没有识别到文字', 3);
    actions('capture', false, true);
    assert.equal(id('source-box').hidden, true);
    source('Tokyo', 'dict', 4);
    fail('dictionaryMiss', 4);
    assert.equal(id('source-box').hidden, false);
    actions('edit', false);
    id('btn-err-edit').click();
    actions(null, false);
    id('source').value = 'Tokyo station';
    id('btn-edit').click();
    actions(null, true);
    assert.equal(id('error').textContent, messages.dictionaryMiss[i]);
  }
});

test('dictionary retries can fail and then succeed before their command replies in each locale', async () => {
  for (const [i, lang] of locales.entries()) {
    let acknowledge;
    const { id, source, fail, retry, event } = await setup(lang, {
      retranslate: () => new Promise(resolve => { acknowledge = resolve; }),
    });
    source('Tokyo', 'dict');
    fail('dictionaryMissing');
    const first = retry.click();
    event('retranslating', 2);
    fail('dictionaryInvalid', 2);
    assert.equal(id('error').textContent, messages.dictionaryInvalid[i]);
    assert.equal(id('btn-err-settings').hidden, false);
    assert.equal(retry.hidden, false);
    const acknowledgeFirst = acknowledge;
    const second = retry.click();
    event('retranslating', 3);
    event('done', 3, { fromDictionary: true, localText: '東京', targetLang: 'ja' });
    acknowledge(3);
    await second;
    acknowledgeFirst(2);
    await first;
    fail('dictionaryInvalid', 2);
    assert.equal(id('error').hidden, true);
    assert.equal(id('error').textContent, '');
    assert.equal(id('error-actions').hidden, true);
    assert.equal(id('status').textContent, messages.offlineDictionary[i]);
    assert.equal(id('status').title, 'dictionary.tsv');
    assert.equal(id('translation').textContent, '東京');
    assert.equal(id('btn-copy').disabled, false);
    assert.equal(id('btn-speak-translation').disabled, false);
  }
});

test('busy labels follow language changes and retries drop only the OCR time', async () => {
  const { source, event, fail, id, retry, save, emit, keydown } = await setup('en');
  let current = 0;
  for (const [mode, key] of [['translate', 'translating'], ['dict', 'lookingUp'], ['explain', 'explaining']]) {
    source('Read', mode, ++current);
    for (const [column, lang] of locales.entries()) {
      await emit('open-settings');
      id('ui-lang').value = lang;
      await save();
      keydown('Escape');
      const busy = messages[key][column];
      const prefix = column === 0 ? messages.ocrTime[column].replace('{time}', '15 ms') + ' · ' : '';
      assert.equal(id('status').textContent, prefix + busy);
      fail('translationUnavailable', current);
      const response = retry.click();
      event('retranslating', ++current);
      await response;
      assert.equal(id('status').textContent, busy);
    }
  }
});

test('status titles and OCR labels follow local hits, locale changes and failures', async () => {
  const profile = { id: 'default', name: 'Default profile', model: 'example', base_url: 'http://localhost', temperature: 0 };
  const { id, emit, save, locale } = await start('index', { ...profile, profiles: [profile], active_profile_id: profile.id });
  let request = 0;
  for (const [i, lang] of locales.entries()) {
    emit('glance', { kind: 'source', id: ++request, text: 'Tokyo', mode: 'translate', ocrMs: 7 });
    emit('glance', { kind: 'done', id: request, cached: true, fromHistory: true, localText: '東京' });
    await emit('open-settings');
    id('ui-lang').value = lang;
    await save();
    assert.equal(locale(), lang);
    const title = messages.defaultProfile[i] + ' · example';
    assert.equal(id('status').title, title);
    assert.equal(id('status').textContent, messages.ocrTime[i].replace('{time}', '7 ms') + ' · ' + messages.fromHistory[i]);
    emit('glance', { kind: 'source', id: ++request, text: 'Tokyo', mode: 'dict' });
    emit('glance', { kind: 'done', id: request, fromDictionary: true, localText: '東京' });
    assert.equal(id('status').title, 'dictionary.tsv');
    emit('glance', { kind: 'source', id: ++request, text: '   ', mode: 'translate' });
    emit('glance', { kind: 'done', id: request, cached: true, localText: 'Saved' });
    assert.equal(id('btn-explain').disabled, true);
    assert.equal(id('status').textContent, messages.cached[i]);
    assert.equal(id('status').title, title);
    emit('glance', { kind: 'source', id: ++request, text: 'Next', mode: 'translate' });
    emit('glance', { kind: 'error', id: request, message: 'translationUnavailable' });
    assert.equal(id('status').textContent, '');
    assert.equal(id('status').title, title);
  }
});

test('the service title follows a same-language model save and a quick switch after a dictionary hit', async () => {
  const a = { id: 'a', name: 'First', model: 'one', base_url: 'http://localhost', temperature: 0 };
  const b = { ...a, id: 'b', name: 'Second', model: 'two' };
  const profiles = [a, b];
  const { id, emit, form, save } = await start('index', { ...a, profiles, active_profile_id: a.id }, {
    switch_profile: ({ id }) => {
      assert.equal(id, b.id);
      return { ...b, profiles, active_profile_id: b.id };
    },
  });
  await emit('open-settings');
  form.elements.model.value = 'updated';
  await save();
  const status = id('status');
  emit('glance', { kind: 'source', id: 1, mode: 'dict', text: 'Tokyo' });
  assert.equal(status.title, 'First · updated');
  emit('glance', { kind: 'done', id: 1, fromDictionary: true, localText: '東京' });
  assert.equal(status.title, 'dictionary.tsv');
  const quick = id('profile-quick');
  quick.value = b.id;
  await quick.onchange();
  assert.equal(status.title, 'Second · two');
  emit('glance', { kind: 'source', id: 3, mode: 'translate', text: 'Hello' });
  emit('glance', { kind: 'done', id: 3, cached: true, fromHistory: true, localText: '你好' });
  assert.equal(status.title, 'Second · two');
});

test('strict dictionary failures switch recovery actions without resending in each locale', async () => {
  for (const [i, lang] of locales.entries()) {
    const { source, fail, event, id, retry, calls } = await setup(lang);
    source('Tokyo', 'dict');
    for (const message of ['dictionaryMissing', 'dictionaryMiss', 'dictionaryInvalid', 'translationUnavailable']) {
      fail(message);
      assert.equal(id('error').textContent, messages[message][i]);
      assert.equal(id('btn-err-settings').hidden, !['dictionaryMissing', 'dictionaryInvalid'].includes(message));
      assert.equal(id('btn-err-edit').hidden, message !== 'dictionaryMiss');
      assert.equal(retry.hidden, message === 'dictionaryMiss');
      assert.equal(id('error-actions').hidden, false);
      assert.equal(id('source').value, 'Tokyo');
    }
    assert.equal(calls.length, 0);
    await retry.click();
    event('done', 2, { fromDictionary: true, targetLang: 'ja', localText: '東京' });
    assert.deepEqual(calls, [{ text: 'Tokyo', mode: 'dict', context: null }]);
    assert.equal(id('error-actions').hidden, true);
    assert.equal(id('status').textContent, messages.offlineDictionary[i]);
    assert.equal(id('status').title, 'dictionary.tsv');
    assert.equal(id('translation').textContent, '東京');
  }
});

test('editing a miss updates recovery without rewriting the live alert or losing the correction', async () => {
  for (const [column, lang] of locales.entries()) {
    const { id, source, fail, retry, calls } = await setup(lang);
    source('Tokyo', 'dict');
    fail('dictionaryMiss');
    const alert = id('error');
    const message = alert.textContent;
    assert.equal(message, messages.dictionaryMiss[column]);
    Object.defineProperty(alert, 'textContent', {
      get: () => message, set() { assert.fail('rewrote the alert while editing'); },
    });
    id('btn-err-edit').click();
    assert.equal(id('error-actions').hidden, true);
    id('source').value = 'Kyoto';
    id('btn-edit').click();
    assert.equal(id('btn-err-edit').hidden, true);
    assert.equal(retry.hidden, false);
    assert.equal(id('source').value, 'Kyoto');
    assert.equal(alert.textContent, message);
    assert.equal(calls.length, 0);
  }
});

test('a language change during an offline edit relabels the error and keeps recovery in sync', async () => {
  const { id, emit, source, fail, retry, save, calls } = await setup();
  source('Tokyo', 'dict');
  fail('dictionaryMiss');
  id('btn-err-edit').click();
  id('source').value = 'Kyoto';
  for (const column of [1, 2, 0]) {
    await emit('open-settings');
    id('ui-lang').value = locales[column];
    await save();
    assert.equal(id('error').textContent, messages.dictionaryMiss[column]);
    assert.equal(id('source').hidden, false);
    assert.equal(id('source').value, 'Kyoto');
    assert.equal(id('error-actions').hidden, true);
    assert.equal(id('btn-edit').textContent, messages.done[column]);
  }
  id('btn-edit').click();
  fail('dictionaryMiss');
  assert.equal(retry.hidden, false);
  await retry.click();
  assert.deepEqual(calls, [{ text: 'Kyoto', mode: 'dict', context: null }]);
});

test('replacement errors with the same action update the alert without touching unchanged controls', async () => {
  for (const [column, lang] of locales.entries()) {
    const { id, source, fail } = await setup(lang);
    source('Tokyo', 'dict');
    fail('dictionaryMissing');
    for (const name of ['error-perm-actions', 'error-actions', 'btn-err-settings', 'btn-err-retry']) {
      Object.defineProperty(id(name), 'hidden', {
        get() { assert.fail('read ' + name); }, set() { assert.fail('rewrote ' + name); },
      });
    }
    Object.defineProperty(id('status'), 'textContent', {
      get() { assert.fail('read empty status'); }, set() { assert.fail('cleared status twice'); },
    });
    fail('dictionaryInvalid');
    assert.equal(id('error').textContent, messages.dictionaryInvalid[column]);
  }
});

test('only a new failure updates the live alert, including after a manual retry', async () => {
  for (const [column, lang] of locales.entries()) {
    const { id, source, fail, retry, event, renderFrame } = await setup(lang);
    const alert = id('error'), writes = [], reveals = [];
    let text = '', hidden = true;
    Object.defineProperties(alert, {
      textContent: { get: () => text, set(value) { writes.push(value); text = value; } },
      hidden: { get: () => hidden, set(value) { if (!value) reveals.push(text); hidden = value; } },
    });
    source();
    event('delta', 1, { text: 'partial' });
    event('delta', 1, { text: ' queued' });
    fail('translationIncomplete');
    fail('translationIncomplete');
    renderFrame();
    assert.equal(id('translation').textContent, '');
    const incomplete = messages.translationIncomplete[column];
    const offline = messages.translationUnavailable[column];
    assert.deepEqual(writes, [incomplete]);
    await retry.click();
    fail('translationIncomplete', 2);
    await retry.click();
    fail('translationUnavailable', 3);
    assert.deepEqual(writes, [incomplete, incomplete, offline]);
    assert.deepEqual(reveals, writes);
    assert.equal(retry.hidden, false);
  }
});

test('changing offline recovery actions and resetting the request touch only changed visibility', async () => {
  for (const lang of locales) {
    const { id, source, fail, keydown, calls } = await setup(lang);
    const changes = [];
    for (const name of ['error-actions', 'error-perm-actions', 'btn-err-retry']) {
      Object.defineProperty(id(name), 'hidden', {
        get() { assert.fail('read ' + name); },
        set(hidden) { changes.push([name, hidden]); },
      });
    }
    source('Tokyo', 'dict');
    fail('dictionaryMissing');
    fail('dictionaryMiss');
    assert.deepEqual(changes.splice(0), [
      ['btn-err-retry', false], ['error-actions', false], ['btn-err-retry', true],
    ]);
    assert.equal(id('btn-err-settings').hidden, true);
    assert.equal(id('btn-err-edit').hidden, false);
    keydown('Enter', { metaKey: true });
    assert.equal(calls.length, 0);
    fail('没有识别到文字');
    assert.deepEqual(changes.splice(0), [['error-perm-actions', false]]);
    assert.equal(id('btn-err-capture').hidden, false);
    source('New input', 'translate', 2);
    assert.deepEqual(changes.splice(0).sort(), [['error-actions', true], ['error-perm-actions', true]]);
    fail('translationUnavailable', 2);
    assert.equal(id('btn-err-capture').hidden, true);
    assert.deepEqual(changes.splice(0), [['btn-err-retry', false], ['error-actions', false]]);
    assert.equal(keydown('Enter', { metaKey: true }), true);
    assert.deepEqual(calls, [{ text: 'New input', mode: 'translate', context: null }]);
    assert.deepEqual(changes.sort(), [['btn-err-retry', true], ['error-actions', true]]);
  }
});

test('history completion uses the current OCR language and the next input clears the time', async () => {
  const { source, event, id, emit, save } = await setup('en');
  source();
  await emit('open-settings');
  id('ui-lang').value = 'zh-CN';
  await save();
  const history = { cached: true, fromHistory: true, localText: 'Saved' };
  event('done', 1, history);
  assert.equal(id('status').textContent, '识别 15 ms · ' + messages.fromHistory[1]);
  for (const [request, ocrMs] of [[2, 0], [3, 23], [4, null]]) {
    event('source', request, { text: 'Next', mode: 'translate', ocrMs });
    event('done', request, history);
    assert.equal(id('status').textContent, (ocrMs ? '识别 23 ms · ' : '') + messages.fromHistory[1]);
  }
});

test('retry after finishing a changed lookup resets position and sends only the new text', async () => {
  const { source, event, fail, id, retry, calls } = await setup();
  source();
  id('source-view').firstElementChild.click();
  event('retranslating', 2);
  fail('dictionaryMiss', 2);
  id('btn-err-edit').click();
  id('source').value = 'New word';
  id('btn-edit').click();
  id('lookup-view').scrollTop = 28;
  await retry.click();
  assert.equal(id('lookup-view').scrollTop, 0);
  assert.deepEqual(calls[1], { text: 'New word', mode: 'dict', context: null });
  event('done', 3, { localText: 'New definition' });
  assert.equal(id('translation').textContent, 'New definition');
});

test('editing a failed lookup sends the edit without its old context, never an empty submission', async () => {
  const { calls, source, event, fail, id, keydown, retry } = await setup();
  source();
  id('source-view').firstElementChild.click();
  event('retranslating', 2);
  fail('连接超时', 2);
  id('btn-edit').click();
  id('source').value = '  revised  ';
  keydown('Enter', { metaKey: true });
  assert.deepEqual(calls[1], { text: 'revised', mode: 'dict', context: null });
  event('retranslating', 3);
  fail('translationUnavailable', 3);
  id('btn-edit').click();
  id('source').value = '    ';
  id('btn-edit').click();
  retry.click();
  assert.equal(calls.length, 2);
  assert.equal(retry.hidden, true);
});

test('only actionable errors offer settings, editing or capture, independent of external text', async () => {
  const { source, fail, id, retry, calls } = await setup();
  source();
  for (const message of ['接口返回 401', '接口地址或模型不存在（404）', 'dictionaryMissing', 'dictionaryInvalid', 'TLS/证书错误']) {
    fail(message);
    assert.equal(id('btn-err-settings').hidden, false, message);
    assert.equal(retry.hidden, false, message);
  }
  for (const message of ['服务端错误（503）', '请求太频繁或额度不足（429）', '接口错误: plain 屏幕录制（401）']) {
    fail(message);
    assert.equal(id('btn-err-settings').hidden, true);
    assert.equal(id('error-perm-actions').hidden, true);
    assert.equal(retry.hidden, false);
  }
  fail('文本超过 50,000 字上限，请分段翻译');
  assert.equal(id('error').textContent, messages.sourceTooLong[0]);
  assert.equal(retry.hidden, true);
  assert.equal(id('btn-err-edit').hidden, false);
  id('btn-err-edit').click();
  assert.equal(id('source').hidden, false);
  assert.equal(calls.length, 0);
});

test('a provider detail replaces native recovery actions and follows the locale without resending', async () => {
  const { source, event, fail, id, calls, retry, emit, save, keydown } = await setup();
  source('Example', 'dict');
  fail('接口返回 401');
  assert.equal(id('btn-err-settings').hidden, false);
  const detail = '接口返回 401：$& {error}';
  fail('接口错误: ' + detail);
  for (const column of [1, 2, 0]) {
    await emit('open-settings');
    id('ui-lang').value = locales[column];
    await save();
    keydown('Escape');
    assert.equal(id('error').textContent, messages.providerError[column].replace('{error}', () => detail));
    assert.equal(id('btn-err-settings').hidden, true);
    assert.equal(retry.hidden, false);
    assert.equal(calls.length, 0);
  }
  await retry.click();
  assert.deepEqual(calls, [{ text: 'Example', mode: 'dict', context: null }]);
  fail('接口错误: another', 2);
  assert.equal(id('error').textContent, messages.providerError[0].replace('{error}', 'another'));
  await retry.click();
  event('done', 3, { localText: 'done' });
  assert.equal(id('error').textContent, '');
  assert.equal(id('translation').textContent, 'done');
  assert.equal(calls.length, 2);
});

test('timeouts replace settings actions and follow the language without resending', async () => {
  const { source, event, fail, id, calls, retry, emit, save, keydown } = await setup();
  source();
  fail('接口返回 404');
  assert.equal(id('btn-err-settings').hidden, false);
  const connection = '连接超时：服务没有及时响应，请检查网络或稍后再试';
  fail(connection);
  for (const column of [1, 2, 0]) {
    await emit('open-settings');
    id('ui-lang').value = locales[column];
    await save();
    keydown('Escape');
    assert.equal(id('error').textContent, column === 1 ? connection : messages.timeout[column]);
    assert.equal(id('btn-err-settings').hidden, true);
    assert.equal(retry.hidden, false);
    assert.equal(calls.length, 0);
  }
  await retry.click();
  fail('流式响应静默超时（120s 无新数据）', 2);
  assert.equal(id('error').textContent, messages.timeout[0]);
  await retry.click();
  event('done', 3, { localText: 'done' });
  assert.equal(id('error').textContent, '');
  assert.equal(id('translation').textContent, 'done');
  assert.equal(calls.length, 2);
});

test('settings relabel a failed request without resending, then allow an explicit retry', async () => {
  const { source, fail, id, calls, retry, keydown, save } = await setup();
  source();
  fail('接口返回 403');
  await id('btn-err-settings').click();
  assert.equal(id('view-settings').hidden, false);
  keydown('Enter', { metaKey: true });
  id('ui-lang').value = 'zh-TW';
  await save();
  assert.equal(id('error').textContent, messages.authError[2].replace('{status}', '403'));
  assert.equal(retry.textContent, messages.retryRequest[2]);
  assert.equal(calls.length, 0);
  // The harness does not advance the delayed return after Save.
  keydown('Escape');
  await retry.click();
  assert.equal(calls.length, 1);
});

test('a rejected command ends the busy state and a later retry can finish before its acknowledgement', async () => {
  let attempt = 0, resolve;
  const { source, event, fail, id, retry } = await setup('zh-CN', {
    retranslate() {
      if (++attempt === 1) throw new Error('internal detail');
      return new Promise(done => { resolve = done; });
    },
  });
  source();
  fail('translationIncomplete');
  await retry.click();
  assert.equal(id('error').textContent, messages.requestFailed[1]);
  assert.equal(id('translation')['aria-busy'], 'false');
  assert.equal(id('skeleton').hidden, true);
  assert.equal(retry.hidden, false);
  const pending = retry.click();
  event('retranslating', 3);
  event('done', 3, { localText: 'saved', cached: true, fromHistory: true });
  resolve(3);
  await pending;
  assert.equal(id('translation').textContent, 'saved');
  assert.equal(id('status').textContent, messages.fromHistory[1]);
  assert.equal(id('error').hidden, true);
});

test('a late command rejection cannot replace a newer source or a restored sentence', async () => {
  for (const restore of [true, false]) {
    let reject;
    const { source, event, fail, id, retry } = await setup('en', {
      retranslate: () => new Promise((_, fail) => { reject = fail; }),
    });
    source();
    event('delta', 1, { text: 'whole' });
    event('done', 1);
    id('source-view').firstElementChild.click();
    if (restore) id('btn-back').click();
    else source('Next', 'translate', 3);
    reject(new Error('late'));
    await flush();
    event('retranslating', 2);
    fail('translationIncomplete', 2);
    assert.equal(id('error').hidden, true);
    assert.equal(retry.hidden, true);
    assert.equal(id('source').value, restore ? 'Read this sentence.' : 'Next');
    assert.equal(id('translation').textContent, restore ? 'whole' : '');
  }
});

test('Back restores the failed sentence and its retry after a word lookup', async () => {
  const { source, event, fail, id, calls, retry } = await setup();
  source();
  fail('translationUnavailable');
  id('source-view').scrollTop = 28;
  id('source-view').firstElementChild.click();
  event('retranslating', 2);
  id('btn-back').click();
  assert.equal(id('error').hidden, false);
  assert.equal(id('error').textContent, messages.translationUnavailable[0]);
  await retry.click();
  assert.deepEqual(calls[1], { text: 'Read this sentence.', mode: 'translate', context: null });
  assert.equal(id('source-view').scrollTop, 28);
  assert.equal(id('translation').classList.contains('fade'), false);
  event('done', 3, { localText: 'Recovered' });
  assert.equal(id('translation').textContent, 'Recovered');
});

test('a failed new capture or clipboard read cannot retry a previous source', async () => {
  let captures = 0;
  const { source, event, fail, id, retry, keydown, calls } = await setup('en', { capture_now: () => { captures++; } });
  source();
  id('btn-edit').click();
  fail('剪贴板里没有文字', 2);
  assert.equal(id('source').value, '');
  assert.equal(id('source-box').hidden, true);
  assert.equal(id('chip').hidden, true);
  assert.equal(id('btn-back').hidden, true);
  assert.equal(id('btn-err-capture').hidden, true);
  fail('尚未获得「屏幕录制」权限', 3);
  assert.equal(id('error-perm-actions').hidden, false);
  assert.equal(retry.hidden, true);
  event('recognizing', 4);
  fail('没有识别到文字。', 4);
  assert.equal(id('btn-err-capture').hidden, false);
  id('btn-err-capture').click();
  assert.equal(captures, 1);
  keydown('Enter', { metaKey: true });
  retry.click();
  assert.equal(calls.length, 0);
  source('Next', 'translate', 5);
  assert.equal(id('source-box').hidden, false);
  assert.equal(id('source').hidden, true);
  assert.equal(id('error-actions').hidden, true);
  assert.equal(id('error-perm-actions').hidden, true);
});

test('recovery failures keep the original alert and allow a second attempt in every locale', async () => {
  for (const [i, lang] of locales.entries()) {
    const reject = () => { throw new Error('internal detail'); };
    const { source, id, fail, retry, calls } = await setup(lang, {
      open_screen_permission_settings: reject, reveal_app_in_finder: reject, capture_now: reject,
    });
    fail('没有识别到文字。');
    for (const [button, key] of [
      ['btn-err-open-perm', 'openSettingsFailed'], ['btn-err-reveal-app', 'revealFailed'],
      ['btn-err-capture', 'captureStartFailed'],
    ]) {
      await id(button).click();
      assert.equal(id('status').textContent, messages[key][i]);
      assert.equal(id('error').textContent, messages.noText[i]);
      assert.equal(id(button).disabled, false);
    }
    fail('剪贴板里没有文字', 2);
    assert.equal(id('error').textContent, messages.clipboardEmpty[i] + ' ' + messages.clipboardHint[i]);
    source('Unknown', 'dict', 3);
    fail('dictionaryMiss', 3);
    assert.equal(retry.hidden, true);
    id('btn-err-edit').click();
    id('source').value = 'Revised';
    id('btn-edit').click();
    assert.equal(retry.hidden, false);
    await retry.click();
    assert.deepEqual(calls, [{ text: 'Revised', mode: 'dict', context: null }]);
  }
});

test('a failed settings action is single-flight and cannot overwrite a newer result', async () => {
  let attempts = 0, reject, resolve;
  const { id, source, fail, event } = await setup('en', {
    get_config() {
      if (attempts++ === 0) return { ui_lang: 'en' };
      return new Promise((done, fail) => { resolve = done; reject = fail; });
    },
  });
  source();
  fail('接口返回 401');
  const button = id('btn-err-settings');
  const first = button.click();
  button.click();
  assert.equal(attempts, 2);
  reject(new Error('internal detail'));
  await first;
  assert.equal(id('status').textContent, messages.settingsUnavailable[0]);
  for (const next of [2, 3]) {
    const opening = button.click();
    source('Next', 'translate', next);
    event('done', next, { cached: true });
    if (next === 2) reject(new Error('late'));
    else resolve({ ui_lang: 'en' });
    await opening;
    assert.equal(id('view-settings').hidden, true);
    assert.equal(id('status').textContent, 'OCR 15 ms · ' + messages.cached[0]);
    assert.equal(button.disabled, false);
    fail('接口返回 401', next);
  }
});
