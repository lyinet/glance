// Main window only, with synthetic events ready before the clock starts.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { start } = require('../tests/ui-harness.js');
const { locales } = require('../ui/lib/i18n.js');
const messages = require('../ui/lib/messages.js');

const baseline = process.argv[2];
const reverse = process.argv[3] === '--reverse';
if (!baseline) throw new Error('./scripts/bench-translation.sh --offline');
let previous;
if (baseline !== '--self') {
  const [main, i18n] = fs.readFileSync(0, 'utf8').split('\0');
  assert.ok(main && i18n);
  previous = { 'main.js': main, 'lib/i18n.js': i18n };
}
const clock = process.hrtime.bigint;
const unicode = ' \n' + '漢'.repeat(1364) + '\r\n';
const unpadded = '漢'.repeat(1364) + '🌐';
const sentence = 'One two three four.';
const passage = Array(4).fill(sentence).join(' ');
assert.equal(Buffer.byteLength(unicode), 4096);
assert.equal(Buffer.byteLength(unpadded), 4096);
const cases = [
  ['memory', 'cached', '  Translated text.\n'],
  ['history', 'fromHistory', 'word'.repeat(1024)],
  ['dictionary', 'offlineDictionary', '東京\nTokyo'],
  ['unavailable', 'translationUnavailable'],
  ['interrupted', 'translationUnavailable'],
  ['miss', 'dictionaryMiss'],
  ['missing', 'dictionaryMissing'],
  ['invalid', 'dictionaryInvalid'],
  ['ocr-history', 'fromHistory', 'Saved text.', 17],
  ['retry-dictionary', 'offlineDictionary', '東京\nTokyo'],
  ['retry-invalid', 'dictionaryInvalid'],
  ['history-utf8', 'fromHistory', unicode],
  ['incomplete', 'translationIncomplete'],
  ['retry-history', 'fromHistory', 'word'.repeat(1024)],
  ['ocr-dictionary', 'offlineDictionary', '東京\nTokyo', 17],
  ['retry-memory', 'cached', 'Saved text.'],
  ['edited-miss', 'dictionaryMiss'],
  ['replace-invalid', 'dictionaryInvalid'],
  ['retry-history-utf8', 'fromHistory', unicode],
  ['retry-miss', 'dictionaryMiss'],
  ['retry-incomplete', 'translationIncomplete'],
  ['replace-miss', 'dictionaryMiss'],
  ['duplicate-incomplete', 'translationIncomplete'],
  ['incomplete-whitespace', 'translationIncomplete'],
  ['interrupted-frame', 'translationUnavailable'],
  ['retry-interrupted', 'translationUnavailable'],
  ['incomplete-utf8', 'translationIncomplete'],
  ['retry-incomplete-utf8', 'translationIncomplete'],
  ['ocr-history-utf8', 'fromHistory', unicode, 17],
  ['history-unpadded', 'fromHistory', unpadded],
  ['ocr-history-unpadded', 'fromHistory', unpadded, 17],
  ['retry-history-unpadded', 'fromHistory', unpadded],
  ['source-after-miss', 'dictionaryMiss'],
  ['source-after-incomplete', 'translationIncomplete'],
  ['source-same-miss', 'dictionaryMiss'],
  ['source-same-incomplete-utf8', 'translationIncomplete'],
  ['source-same-plain', 'translationUnavailable'],
  ['source-same-plain-ocr', 'translationUnavailable'],
  ['source-after-plain', 'translationUnavailable'],
  ['source-same-mode-change', 'dictionaryMiss'],
  ['source-lookup-short', 'dictionaryMiss'],
  ['source-lookup-same', 'dictionaryMiss'],
  ['source-lookup-changed', 'dictionaryMiss'],
  ['source-lookup-moved', 'dictionaryMiss'],
  ['source-lookup-moved-short', 'dictionaryMiss'],
];

async function open(column, before) {
  const profile = { id: 'local', name: 'Local', model: 'example', base_url: 'http://localhost' };
  let request = 0;
  let expectedRetry;
  const { id, emit, renderFrame, document } = await start('index',
    { ...profile, ui_lang: locales[column], profiles: [profile], active_profile_id: profile.id },
    { retranslate(args) {
      assert.deepEqual({ ...args }, expectedRetry);
      // The native command announces the new request before returning its id.
      emit('glance', { kind: 'retranslating', id: ++request });
      return request;
    } }, undefined, before ? previous : undefined);
  // Avoid charging either version for a linear scan of the mock HTML on ID lookup.
  const query = document.querySelector.bind(document);
  const buttons = new Map(['#btn-settings', '#btn-book'].map(key => [key, query(key)]));
  document.querySelector = key => buttons.get(key) ?? query(key);
  const tr = id('translation'), source = id('source'), sourceBox = id('source-box'), status = id('status');
  const copy = id('btn-copy'), speech = id('btn-speak-translation');
  const error = id('error'), retry = id('btn-err-retry'), skeleton = id('skeleton');
  const edit = id('btn-err-edit'), settings = id('btn-err-settings'), explain = id('btn-explain');
  const editor = id('btn-edit');
  const view = id('source-view'), chip = id('chip'), switchMode = id('btn-mode');
  const lookupView = id('lookup-view'), back = id('btn-back');
  const actions = id('error-actions'), capture = id('btn-err-capture'), permissions = id('error-perm-actions');
  return async ([name, label, text, ocrMs = null]) => {
    let id = ++request;
    const dict = label === 'offlineDictionary' || label.startsWith('dictionary');
    const lookup = name.startsWith('source-lookup-');
    const mode = dict && !lookup ? 'dict' : 'translate';
    const plain = name.startsWith('source-') && name.includes('-plain');
    const input = lookup ? (name.endsWith('-short') ? sentence : passage)
      : plain ? unpadded : name === 'source-same-incomplete-utf8' ? 'One two three four. '.repeat(4)
      : dict ? 'Tokyo' : 'Original sentence.';
    const retrying = name.startsWith('retry-');
    emit('glance', { kind: 'source', id, mode, text: input, ocrMs: retrying ? 17 : ocrMs });
    if (retrying) {
      const message = dict ? 'dictionaryMissing' : 'translationUnavailable';
      emit('glance', { kind: 'error', id, message });
      assert.equal(error.textContent, messages[message][column]);
      assert.equal(settings.hidden, !dict);
      assert.equal(retry.hidden, false);
      expectedRetry = { text: input, mode, context: null };
      await retry.click();
      expectedRetry = undefined;
      assert.equal(request, id + 1);
      id = request;
      assert.equal(error.hidden, true);
      assert.equal(actions.hidden, true);
      assert.equal(retry.hidden, true);
      assert.equal(tr['aria-busy'], 'true');
    }
    if (name === 'incomplete-whitespace') {
      emit('glance', { kind: 'delta', id, text: ' \n\u3000' });
      assert.equal(tr.textContent, '');
      assert.equal(skeleton.hidden, false);
    } else if (name.startsWith('interrupted') || name === 'retry-interrupted' || label === 'translationIncomplete') {
      const multibyte = name.endsWith('incomplete-utf8');
      const first = multibyte ? unicode : 'partial';
      emit('glance', { kind: 'delta', id, text: first });
      emit('glance', { kind: 'delta', id, text: ' tail' });
      const flushed = name === 'interrupted-frame' || multibyte;
      if (flushed) renderFrame();
      if (multibyte) emit('glance', { kind: 'delta', id, text: ' pending' });
      assert.equal(tr.textContent, flushed ? first + ' tail' : first);
      assert.equal(tr['aria-busy'], 'true');
      assert.equal(skeleton.hidden, true);
    }
    if (name === 'edited-miss') {
      editor.click();
      source.value = 'Kyoto';
      editor.click();
      assert.equal(source.hidden, true);
    }
    if (name.startsWith('replace-')) {
      emit('glance', { kind: 'error', id, message: 'dictionaryMissing' });
      assert.equal(error.textContent, messages.dictionaryMissing[column]);
      assert.equal(settings.hidden, false);
      assert.equal(retry.hidden, false);
    }
    if (name === 'duplicate-incomplete') {
      emit('glance', { kind: 'error', id, message: label });
      assert.equal(error.textContent, messages[label][column]);
      assert.equal(tr.textContent, '');
    }
    // Measure replacement separately. The failure and any preceding stream are setup.
    if (name.startsWith('source-')) {
      if (lookup) {
        emit('glance', { kind: 'done', id, localText: 'Saved text.', cached: true, fromHistory: true });
        view.scrollTop = 37;
        const moved = name.startsWith('source-lookup-moved');
        const word = moved ? view.lastElementChild : view.firstElementChild;
        expectedRetry = { text: moved ? 'four' : 'One', mode: 'dict', context: sentence };
        word.focus();
        assert.equal(word.tabIndex, 0);
        if (moved) assert.equal(view.firstElementChild.tabIndex, -1);
        word.click();
        expectedRetry = undefined;
        assert.equal(request, id + 1);
        id = request;
        assert.equal(view.hidden, true);
        assert.equal(back.hidden, false);
      }
      emit('glance', { kind: 'error', id, message: label });
      assert.equal(error.textContent, messages[label][column]);
      assert.equal(error.hidden, false);
      assert.equal(tr.textContent, '');
      const next = { kind: 'source', id: ++request,
        mode: name === 'source-same-mode-change' ? 'translate' : mode,
        text: lookup || name.startsWith('source-same-') ? input : plain ? '另一句。' : 'Kyoto' };
      if (name === 'source-lookup-changed') next.text = input.replace(/four\.$/, 'five.');
      if (name === 'source-same-plain-ocr') next.ocrMs = 23;
      const begin = clock();
      emit('glance', next);
      const ns = Number(clock() - begin);
      renderFrame();
      assert.equal(source.value, next.text);
      assert.equal(view.textContent, next.text);
      if (lookup) {
        assert.equal(view.hidden, false);
        assert.equal(view.scrollTop, 0);
        assert.equal(view.firstElementChild.tabIndex, 0);
        assert.equal(view.lastElementChild.tabIndex, -1);
        assert.equal(lookupView.hidden, true);
        assert.equal(lookupView.textContent, '');
        assert.equal(back.hidden, true);
      }
      assert.equal(chip.hidden, false);
      assert.equal(chip.textContent, messages[next.mode][column]);
      assert.equal(switchMode.textContent, messages[next.mode === 'dict' ? 'toSentence' : 'toDictionary'][column]);
      assert.equal(sourceBox.hidden, false);
      assert.equal(tr.textContent, '');
      assert.equal(tr['aria-busy'], 'true');
      assert.equal(skeleton.hidden, false);
      assert.equal(error.hidden, true);
      assert.equal(error.textContent, '');
      assert.equal(actions.hidden, true);
      assert.equal(retry.hidden, true);
      assert.equal(copy.disabled, true);
      assert.equal(speech.disabled, true);
      assert.equal(explain.disabled, true);
      const time = next.ocrMs ? messages.ocrTime[column].replace('{time}', next.ocrMs + ' ms') + ' · ' : '';
      assert.equal(status.textContent, time + messages[next.mode === 'dict' ? 'lookingUp' : 'translating'][column]);
      return ns;
    }
    const failed = text === undefined;
    const event = failed ? { kind: 'error', id, message: label }
      : { kind: 'done', id, localText: text, ms: 0, cached: !dict,
        fromHistory: label === 'fromHistory', fromDictionary: dict, targetLang: 'ja' };
    const begin = clock();
    emit('glance', event);
    const ns = Number(clock() - begin);
    renderFrame();
    assert.equal(source.value, name === 'edited-miss' ? 'Kyoto' : input);
    assert.equal(sourceBox.hidden, false);
    assert.equal(tr.textContent, text ?? '');
    assert.equal(tr['aria-busy'], 'false');
    assert.equal(tr.classList.contains('fade'), !failed && !dict);
    assert.equal(skeleton.hidden, true);
    assert.equal(error.hidden, !failed);
    if (!failed) assert.equal(error.textContent, '');
    assert.equal(actions.hidden, !failed);
    const needsEdit = label === 'dictionaryMiss' && name !== 'edited-miss';
    assert.equal(retry.hidden, !failed || needsEdit);
    assert.equal(permissions.hidden, true);
    if (failed) {
      assert.equal(edit.hidden, !needsEdit);
      assert.equal(settings.hidden, label !== 'dictionaryMissing' && label !== 'dictionaryInvalid');
      assert.equal(capture.hidden, true);
      assert.equal(status.textContent, '');
    }
    assert.equal(copy.disabled, failed);
    assert.equal(speech.disabled, failed);
    assert.equal(explain.disabled, failed);
    assert.equal(status.title, label === 'offlineDictionary' ? 'dictionary.tsv' : 'Local · example');
    const prefix = ocrMs ? messages.ocrTime[column].replace('{time}', ocrMs + ' ms') + ' · ' : '';
    assert.equal((failed ? error : status).textContent, prefix + messages[label][column]);
    return ns;
  };
}

async function run() {
  const pages = [];
  for (const index of locales.keys()) pages.push([await open(index, !reverse), await open(index, reverse)]);
  const columns = [previous ? baseline : 'worktree', 'worktree'];
  if (reverse) columns.reverse();
  console.log(columns.join(' -> '), '| p50/p95 µs | 21 warmup + 101 pairs | mean over en/zh-CN/zh-TW');
  // Exercise transitions between different error actions and result sources on both sides.
  const results = new Map(cases.map(scenario => [scenario, [[], []]]));
  for (let i = -21; i < 101; i++) {
    for (const [scenario, samples] of results) {
      for (const version of [i & 1, 1 - (i & 1)]) {
        let ns = 0;
        for (const pair of pages) ns += await pair[version](scenario);
        if (i >= 0) samples[version].push(ns / (1000 * pages.length));
      }
    }
  }
  for (const [scenario, samples] of results) {
    const [before, after] = samples.map(list => list.sort((a, b) => a - b));
    const stats = list => [list[50], list[95]].map(n => n.toFixed(3)).join('/');
    console.log(scenario[0], stats(before), '->', stats(after), 'p50', (before[50] / after[50]).toFixed(2) + 'x');
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
