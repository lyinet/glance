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
];

async function open(column, before) {
  const { id, emit, renderFrame, document } = await start('index',
    { ui_lang: locales[column] }, {}, undefined, before ? previous : undefined);
  // Avoid charging either version for a linear scan of the mock HTML on ID lookup.
  const query = document.querySelector.bind(document);
  const buttons = new Map(['#btn-settings', '#btn-book'].map(key => [key, query(key)]));
  document.querySelector = key => buttons.get(key) ?? query(key);
  const tr = id('translation'), source = id('source'), status = id('status');
  const copy = id('btn-copy'), speech = id('btn-speak-translation');
  const error = id('error'), retry = id('btn-err-retry'), skeleton = id('skeleton');
  let request = 0;
  return ([name, label, text]) => {
    const id = ++request;
    const fromDictionary = name === 'dictionary';
    const mode = fromDictionary ? 'dict' : 'translate';
    const input = fromDictionary ? 'Tokyo' : 'Original sentence.';
    emit('glance', { kind: 'source', id, mode, text: input });
    if (name === 'interrupted') {
      emit('glance', { kind: 'delta', id, text: 'partial' });
      emit('glance', { kind: 'delta', id, text: ' pending' });
      assert.equal(tr.textContent, 'partial');
    }
    const miss = text === undefined;
    const done = { kind: 'done', id, ms: 0, cached: !fromDictionary,
      fromHistory: name === 'history', fromDictionary, targetLang: 'ja' };
    const events = miss ? [{ kind: 'error', id, message: label }]
      : before ? [{ kind: 'delta', id, text }, done] : [{ ...done, localText: text }];
    const begin = clock();
    for (const event of events) emit('glance', event);
    const ns = Number(clock() - begin);
    renderFrame();
    assert.equal(source.value, input);
    assert.equal(tr.textContent, text ?? '');
    assert.equal(tr['aria-busy'], 'false');
    assert.equal(tr.classList.contains('streaming'), false);
    assert.equal(tr.classList.contains('fade'), !miss && !fromDictionary);
    assert.equal(skeleton.hidden, true);
    assert.equal(error.hidden, !miss);
    assert.equal(retry.hidden, !miss);
    assert.equal(copy.disabled, miss);
    assert.equal(speech.disabled, miss);
    assert.equal((miss ? error : status).textContent, messages[label][column]);
    return ns;
  };
}

async function run() {
  const pages = [];
  for (const index of locales.keys()) pages.push([await open(index, true), await open(index, false)]);
  console.log(baseline, '-> worktree | p50/p95 µs | 21 warmup + 101 pairs | mean over en/zh-CN/zh-TW');
  for (const scenario of cases) {
    const samples = [[], []];
    for (let i = -21; i < 101; i++) {
      for (const version of [i & 1, 1 - (i & 1)]) {
        let ns = 0;
        for (const pair of pages) ns += pair[version](scenario);
        if (i >= 0) samples[version].push(ns / (1000 * pages.length));
      }
    }
    const [before, after] = samples.map(list => list.sort((a, b) => a - b));
    const stats = list => [list[50], list[95]].map(n => n.toFixed(3)).join('/');
    console.log(scenario[0], stats(before), '->', stats(after), 'p50', (before[50] / after[50]).toFixed(2) + 'x');
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
