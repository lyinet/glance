// Main window only. No real data, network, timers, native commands or rendering.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { start } = require('../tests/ui-harness.js');
const messages = require('../ui/lib/messages.js');
const { locales } = require('../ui/lib/i18n.js');
const baseline = process.argv[2];
if (!baseline) throw new Error('./scripts/bench-retry.sh');
const [main, i18n] = fs.readFileSync(0, 'utf8').split('\0');
assert.ok(main && i18n, baseline);
const previous = { 'main.js': main, 'lib/i18n.js': i18n };
const clock = process.hrtime.bigint;

async function openPage(ui_lang, before) {
  let counter = 0, calls = 0, submitted;
  const page = await start('index', { ui_lang }, {
    retranslate(args) {
      calls++;
      submitted = args;
      return ++counter;
    },
  }, undefined, before ? previous : undefined);
  const { id, emit } = page;
  const edit = id('btn-edit'), send = id('btn-retranslate'), retry = id('btn-err-retry');
  const tr = id('translation'), alert = id('error'), words = id('source-view');
  const click = before ? () => { edit.click(); send.click(); } : () => retry.click();
  return async (text, message, expected) => {
    const initial = calls;
    const source = ++counter;
    emit('glance', { kind: 'source', id: source, text, mode: 'translate' });
    const first = words.firstElementChild;
    const error = { kind: 'error', id: source, message };
    const startError = clock();
    emit('glance', error);
    const alertTime = clock() - startError;
    assert.equal(alert.hidden, false);
    assert.equal(alert.textContent, expected);
    assert.equal(tr['aria-busy'], 'false');
    assert.equal(calls, initial);
    if (!before) assert.equal(retry.hidden, false);

    const startRetry = clock();
    const response = click();
    const retryTime = clock() - startRetry;
    assert.equal(calls, initial + 1);
    assert.deepEqual({ ...submitted }, { text, mode: 'translate', context: null });
    assert.equal(alert.hidden, true);
    assert.equal(tr['aria-busy'], 'true');
    assert.equal(id('source').value, text);
    assert.ok((first === words.firstElementChild) === !before);
    emit('glance', { kind: 'retranslating', id: counter });
    emit('glance', { kind: 'delta', id: counter, text: 'ok' });
    emit('glance', { kind: 'done', id: counter, cached: true });
    await response;
    assert.equal(tr.textContent, 'ok');
    assert.equal(tr['aria-busy'], 'false');
    return [Number(alertTime) / 1000, Number(retryTime) / 1000];
  };
}

async function run() {
  const pages = [];
  for (const lang of locales) pages.push([await openPage(lang, true), await openPage(lang, false)]);
  console.log(baseline, '-> worktree | p50/p95 µs | 21 warmup + 101 paired samples | en/zh-CN/zh-TW');
  for (const length of [8, 512]) {
    const text = 'example '.repeat(length).trim();
    const samples = [[[], []], [[], []]];
    for (let i = -21; i < 101; i++) {
      const column = (i + 21) % locales.length;
      const offline = (i & 2) === 0;
      const reason = offline ? 'translationUnavailable' : '服务端错误（503）';
      const label = offline ? messages.translationUnavailable[column]
        : column === 1 ? reason : messages.serviceError[column].replace('{status}', '503');
      for (const v of [i & 1, 1 - (i & 1)]) {
        const pair = await pages[column][v](text, reason, label);
        if (i >= 0) pair.forEach((value, op) => samples[op][v].push(value));
      }
    }
    for (const [op, name] of ['error', 'retry'].entries()) {
      const [before, after] = samples[op].map(list => list.sort((a, b) => a - b));
      const percentiles = list => [list[50], list[95]].map(n => n.toFixed(2)).join('/');
      console.log(length, name, percentiles(before), '->', percentiles(after),
        'p50', (before[50] / after[50]).toFixed(2) + 'x');
    }
  }
}

run().catch(err => { console.error(err.message); process.exitCode = 1; });
