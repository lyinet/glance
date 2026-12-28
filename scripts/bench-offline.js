// Main window only, with synthetic events ready before the clock starts.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { start } = require('../tests/ui-harness.js');
const { locales } = require('../ui/lib/i18n.js');
const messages = require('../ui/lib/messages.js');

const baseline = process.argv[2];
if (!baseline) throw new Error('./scripts/bench-translation.sh --offline');
const previous = fs.readFileSync(0, 'utf8');
assert.ok(previous);
const clock = process.hrtime.bigint;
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
];

async function open(column, before) {
  const { id, emit, renderFrame, document } = await start('index',
    { ui_lang: locales[column] }, {}, undefined, before ? previous : undefined);
  // Avoid charging either version for a linear scan of the mock HTML on ID lookup.
  const query = document.querySelector.bind(document);
  const buttons = new Map(['#btn-settings', '#btn-book'].map(key => [key, query(key)]));
  document.querySelector = key => buttons.get(key) ?? query(key);
  const tr = id('translation'), source = id('source'), sourceBox = id('source-box'), status = id('status');
  const copy = id('btn-copy'), speech = id('btn-speak-translation');
  const error = id('error'), retry = id('btn-err-retry'), skeleton = id('skeleton');
  const edit = id('btn-err-edit'), settings = id('btn-err-settings'), explain = id('btn-explain');
  const actions = id('error-actions'), capture = id('btn-err-capture'), permissions = id('error-perm-actions');
  let request = 0;
  return ([name, label, text, ocrMs = null]) => {
    const id = ++request;
    const dict = label === 'offlineDictionary' || label.startsWith('dictionary');
    const mode = dict ? 'dict' : 'translate';
    const input = dict ? 'Tokyo' : 'Original sentence.';
    emit('glance', { kind: 'source', id, mode, text: input, ocrMs });
    if (name === 'interrupted') {
      emit('glance', { kind: 'delta', id, text: 'partial' });
      emit('glance', { kind: 'delta', id, text: ' pending' });
      assert.equal(tr.textContent, 'partial');
    }
    const failed = text === undefined;
    const event = failed ? { kind: 'error', id, message: label }
      : { kind: 'done', id, localText: text, ms: 0, cached: !dict,
        fromHistory: label === 'fromHistory', fromDictionary: dict, targetLang: 'ja' };
    const begin = clock();
    emit('glance', event);
    const ns = Number(clock() - begin);
    renderFrame();
    assert.equal(source.value, input);
    assert.equal(sourceBox.hidden, false);
    assert.equal(tr.textContent, text ?? '');
    assert.equal(tr['aria-busy'], 'false');
    assert.equal(tr.classList.contains('streaming'), false);
    assert.equal(tr.classList.contains('fade'), !failed && !dict);
    assert.equal(skeleton.hidden, true);
    assert.equal(error.hidden, !failed);
    if (!failed) assert.equal(error.textContent, '');
    assert.equal(actions.hidden, !failed);
    assert.equal(retry.hidden, !failed || name === 'miss');
    if (failed) {
      assert.equal(edit.hidden, name !== 'miss');
      assert.equal(settings.hidden, name !== 'missing' && name !== 'invalid');
      assert.equal(capture.hidden, true);
      assert.equal(permissions.hidden, true);
      assert.equal(status.textContent, '');
    }
    assert.equal(copy.disabled, failed);
    assert.equal(speech.disabled, failed);
    assert.equal(explain.disabled, failed);
    assert.equal(status.title === 'dictionary.tsv', name === 'dictionary');
    const prefix = ocrMs ? messages.ocrTime[column].replace('{time}', ocrMs + ' ms') + ' · ' : '';
    assert.equal((failed ? error : status).textContent, prefix + messages[label][column]);
    return ns;
  };
}

async function run() {
  const pages = [];
  for (const index of locales.keys()) pages.push([await open(index, true), await open(index, false)]);
  console.log(baseline, '-> worktree | p50/p95 µs | 21 warmup + 101 pairs | mean over en/zh-CN/zh-TW');
  // Exercise transitions between different error actions and result sources on both sides.
  const results = new Map(cases.map(scenario => [scenario, [[], []]]));
  for (let i = -21; i < 101; i++) {
    for (const [scenario, samples] of results) {
      for (const version of [i & 1, 1 - (i & 1)]) {
        let ns = 0;
        for (const pair of pages) ns += pair[version](scenario);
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
