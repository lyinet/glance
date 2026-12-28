// Main window only. No real data, network, timers, native commands or rendering.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { start } = require('../tests/ui-harness.js');
const messages = require('../ui/lib/messages.js');
const { locales } = require('../ui/lib/i18n.js');
const baseline = process.argv[2];
const compare = process.argv[3] === '--compare';
if (!baseline) throw new Error('./scripts/bench-retry.sh');
const [main, i18n] = fs.readFileSync(0, 'utf8').split('\0');
assert.ok(main && i18n, baseline);
const previous = { 'main.js': main, 'lib/i18n.js': i18n };
const clock = process.hrtime.bigint;

async function openPage(ui_lang, before) {
  let counter = 0, calls = 0, submitted;
  const profile = { id: 'local', name: 'Local', model: 'example', base_url: 'http://localhost' };
  const page = await start('index', { ...profile, ui_lang, profiles: [profile], active_profile_id: profile.id }, {
    retranslate(args) {
      calls++;
      submitted = args;
      return ++counter;
    },
  }, undefined, before ? previous : undefined);
  const { id, emit, renderFrame } = page;
  const edit = id('btn-edit'), send = id('btn-retranslate'), retry = id('btn-err-retry');
  const tr = id('translation'), alert = id('error'), words = id('source-view');
  const legacy = before && !compare;
  const click = legacy ? () => { edit.click(); send.click(); } : () => retry.click();
  return async (text, failures) => {
    emit('glance', { kind: 'source', id: ++counter, text, mode: 'translate' });
    const first = words.firstElementChild;
    const timings = [];
    for (const [message, expected] of failures) {
      const initial = calls;
      if (message === 'translationIncomplete') {
        emit('glance', { kind: 'delta', id: counter, text: 'partial' });
        emit('glance', { kind: 'delta', id: counter, text: ' queued' });
        assert.equal(tr.textContent, 'partial');
      }
      const error = { kind: 'error', id: counter, message };
      const startError = clock();
      emit('glance', error);
      const alertTime = clock() - startError;
      assert.equal(alert.hidden, false);
      assert.equal(alert.textContent, expected);
      assert.equal(tr['aria-busy'], 'false');
      assert.equal(tr.textContent, '');
      assert.equal(calls, initial);
      if (!legacy) assert.equal(retry.hidden, false);

      const startRetry = clock();
      const response = click();
      const retryTime = clock() - startRetry;
      assert.equal(calls, initial + 1);
      assert.deepEqual({ ...submitted }, { text, mode: 'translate', context: null });
      assert.equal(alert.hidden, true);
      assert.equal(tr['aria-busy'], 'true');
      assert.equal(id('source').value, text);
      assert.ok((first === words.firstElementChild) === !legacy);
      emit('glance', { kind: 'retranslating', id: counter });
      await response;
      timings.push([Number(alertTime) / 1000, Number(retryTime) / 1000]);
    }
    emit('glance', { kind: 'delta', id: counter, text: 'ok' });
    if (compare) renderFrame();
    emit('glance', { kind: 'done', id: counter, cached: true });
    assert.equal(tr.textContent, 'ok');
    assert.equal(tr['aria-busy'], 'false');
    return timings;
  };
}

async function run() {
  const pages = [];
  for (const lang of locales) pages.push([await openPage(lang, true), await openPage(lang, false)]);
  console.log(baseline, '-> worktree | p50/p95 µs | 21 warmup + 101 paired samples | en/zh-CN/zh-TW');
  const names = compare ? ['offline', '503', 'partial', 'retry'] : ['error', 'retry'];
  for (const length of [8, 512]) {
    const text = 'example '.repeat(length).trim();
    const samples = names.map(() => [[], []]);
    for (let index = -21; index < 101; index++) {
      const column = (index + 21) % locales.length;
      const offline = ['translationUnavailable', messages.translationUnavailable[column]];
      const reason = '服务端错误（503）';
      const service = [reason, column === 1 ? reason : messages.serviceError[column].replace('{status}', '503')];
      const failures = compare ? [offline, service, ['translationIncomplete', messages.translationIncomplete[column]]]
        : [(index & 2) === 0 ? offline : service];
      for (const version of [index & 1, 1 - (index & 1)]) {
        const timings = await pages[column][version](text, failures);
        if (index < 0) continue;
        for (const [step, [alertTime, retryTime]] of timings.entries()) {
          samples[step][version].push(alertTime);
          samples.at(-1)[version].push(retryTime);
        }
      }
    }
    for (const [op, name] of names.entries()) {
      const [before, after] = samples[op].map(list => list.sort((left, right) => left - right));
      const median = Math.floor(before.length / 2);
      const tail = Math.ceil(before.length * 0.95) - 1;
      const percentiles = list => [list[median], list[tail]].map(value => value.toFixed(2)).join('/');
      console.log(length, name, percentiles(before), '->', percentiles(after),
        'p50', (before[median] / after[median]).toFixed(2) + 'x');
    }
  }
}

run().catch(err => { console.error(err.message); process.exitCode = 1; });
