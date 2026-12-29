// Main window only. No real data, network, timers, native commands or rendering.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { start } = require('../tests/ui-harness.js');
const messages = require('../ui/lib/messages.js');
const { locales } = require('../ui/lib/i18n.js');
const baseline = process.argv[2];
const nine = process.argv[3] === '--nine';
const eightPlus = nine || process.argv[3] === '--eight';
const sevenPlus = eightPlus || process.argv[3] === '--seven';
const checkFrames = sevenPlus || process.argv[3] === '--six';
const extended = checkFrames || process.argv[3] === '--five';
const compare = extended || process.argv[3] === '--compare';
if (!baseline) throw new Error('./scripts/bench-retry.sh');
let previous;
if (baseline !== 'worktree') {
  const [main, i18n] = fs.readFileSync(0, 'utf8').split('\0');
  assert.ok(main && i18n, baseline);
  previous = { 'main.js': main, 'lib/i18n.js': i18n };
}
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
  const busy = messages.translating[locales.indexOf(ui_lang)];
  const legacy = before && !compare;
  const click = legacy ? () => { edit.click(); send.click(); } : () => retry.click();
  return async (text, failures) => {
    emit('glance', { kind: 'source', id: ++counter, text, mode: 'translate' });
    const first = words.firstElementChild;
    if (sevenPlus) assert.ok(first);
    const timings = [];
    if (extended) words.scrollTop = 72;
    for (const { message, expected, settings = false, flushed, whitespace, streamError } of failures) {
      const initial = calls;
      if (message === 'translationIncomplete' || streamError) {
        emit('glance', { kind: 'delta', id: counter, text: 'partial' });
        if (flushed) {
          emit('glance', { kind: 'delta', id: counter, text: ' visible' });
          renderFrame();
        }
        emit('glance', { kind: 'delta', id: counter, text: ' queued' });
        assert.equal(tr.textContent, flushed ? 'partial visible' : 'partial');
      }
      if (whitespace) {
        // A frame queued before the previous failure must not flush a new blank prefix.
        emit('glance', { kind: 'delta', id: counter, text: '  ' });
        renderFrame();
        assert.equal(tr.textContent, '');
        assert.equal(id('skeleton').hidden, false);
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
      if (extended) assert.equal(id('btn-err-settings').hidden, !settings);
      if (streamError) {
        for (const name of ['error-perm-actions', 'btn-err-edit', 'btn-err-capture']) {
          assert.equal(id(name).hidden, true);
        }
      }
      if (checkFrames) assert.equal(tr.classList.contains('streaming'), false);
      if (sevenPlus) assert.equal(id('skeleton').hidden, true);

      const startRetry = clock();
      const response = click();
      const retryTime = clock() - startRetry;
      assert.equal(calls, initial + 1);
      assert.deepEqual({ ...submitted }, { text, mode: 'translate', context: null });
      assert.equal(alert.hidden, true);
      assert.equal(tr['aria-busy'], 'true');
      assert.equal(id('source').value, text);
      assert.ok((first === words.firstElementChild) === !legacy);
      if (extended) {
        assert.equal(words.scrollTop, 72);
        assert.equal(page.document.activeElement, tr);
        if (sevenPlus) {
          assert.equal(id('status').textContent, busy);
          assert.equal(retry.hidden, true);
        }
        if (checkFrames) {
          emit('glance', { kind: 'delta', id: error.id, text: 'late' });
          // Carry queued frames across the timeout and the last recovery.
          if (!sevenPlus || (!flushed && !streamError)) renderFrame();
        }
        emit('glance', { kind: 'done', id: error.id, localText: 'stale' });
        assert.equal(tr.textContent, '');
      }
      emit('glance', { kind: 'retranslating', id: counter });
      await response;
      if (streamError) {
        emit('glance', { ...error, message: 'dictionaryMissing' });
        assert.equal(alert.hidden, true);
        assert.equal(id('skeleton').hidden, false);
      }
      timings.push([Number(alertTime) / 1000, Number(retryTime) / 1000]);
    }
    emit('glance', { kind: 'delta', id: counter, text: 'ok' });
    if (eightPlus) emit('glance', { kind: 'delta', id: counter, text: ' now' });
    if (compare) renderFrame();
    if (eightPlus) assert.equal(tr.textContent, 'ok now');
    emit('glance', { kind: 'done', id: counter, cached: true });
    assert.equal(tr.textContent, eightPlus ? 'ok now' : 'ok');
    assert.equal(tr['aria-busy'], 'false');
    if (extended) assert.equal(alert.textContent, '');
    if (checkFrames) assert.equal(retry.hidden, true);
    return timings;
  };
}

function scenarios(column, index) {
  const plain = message => ({ message, expected: messages[message][column] });
  const offline = plain('translationUnavailable');
  const http = (message, key, status, settings = false) => ({
    message, expected: column === 1 ? message : messages[key][column].replace('{status}', status), settings,
  });
  const service = http(extended ? '服务端错误（503），通常是服务方临时故障，请稍后再试' : '服务端错误（503）', 'serviceError', '503');
  if (!compare) return [(index & 2) === 0 ? offline : service];
  const partial = plain('translationIncomplete');
  const failures = [offline, service, partial];
  if (extended) failures.push(
    http('接口地址或模型不存在（404），请检查接口地址与模型名', 'notFound', '404', true),
    http('请求太频繁或额度不足（429），请稍后再试，或检查账户余额', 'rateLimit', '429'),
  );
  if (checkFrames) failures.push({ ...partial, flushed: true });
  if (sevenPlus) failures.push({
    ...http('服务端处理超时（408），请稍后再试', 'timeout', '408'), whitespace: true,
  });
  if (eightPlus) {
    // A service detail can look like a native heading. It must remain literal.
    const detail = '接口返回 401：sample ' + index + ' {error} $&';
    failures.push({
      message: '接口错误: ' + detail,
      expected: messages.providerError[column].replace('{error}', () => detail),
      streamError: true,
    });
  }
  if (nine) {
    const message = '流式响应静默超时（120s 无新数据）';
    failures.push({
      message, expected: column === 1 ? message : messages.timeout[column],
      flushed: true, streamError: true,
    });
  }
  return failures;
}

async function openPairs(reverse) {
  const pages = [];
  for (const lang of locales) {
    const pair = [await openPage(lang, !reverse), await openPage(lang, reverse)];
    pages.push(reverse ? pair.reverse() : pair);
  }
  return { pages, reverse };
}

async function measure({ pages, reverse }, samples, text, warmup, count) {
  for (let index = -warmup; index < count; index++) {
    const column = (index + warmup) % locales.length;
    const failures = scenarios(column, index);
    // Do not let the first VM flatten or hash the other VM's provider detail.
    const other = eightPlus ? scenarios(column, index) : failures;
    const first = (index & 1) ^ Number(reverse);
    for (const version of [first, 1 - first]) {
      const timings = await pages[column][version](text, version === first ? failures : other);
      if (index < 0) continue;
      for (const [step, [alertTime, retryTime]] of timings.entries()) {
        samples[step][version].push(alertTime);
        samples.at(-1)[version].push(retryTime);
      }
    }
  }
}

async function run() {
  const shortWarmup = sevenPlus ? 60 : checkFrames ? 84 : 21;
  const longWarmup = sevenPlus ? 15 : 21;
  const count = sevenPlus ? 51 : 101;
  const groups = [await openPairs(false)];
  if (sevenPlus) groups.push(await openPairs(true));
  console.log(baseline, '-> worktree | p50/p95 µs |', checkFrames ? shortWarmup + '/' + longWarmup : shortWarmup,
    'warmup +', count, 'paired samples' + (sevenPlus ? ' x 2' : ''), '| en/zh-CN/zh-TW');
  const names = compare ? ['offline', '503', 'partial'] : ['error'];
  if (extended) names.push('404', '429');
  if (checkFrames) names.push('flushed');
  if (sevenPlus) names.push('408');
  if (eightPlus) names.push('provider');
  if (nine) names.push('idle');
  names.push('retry');
  for (const length of [8, 512]) {
    const text = 'example '.repeat(length).trim();
    const samples = names.map(() => [[], []]);
    for (const group of groups) {
      await measure(group, samples, text, length === 8 ? shortWarmup : longWarmup, count);
    }
    for (const [op, name] of names.entries()) {
      const [before, after] = samples[op].map(list => list.sort((left, right) => left - right));
      if (checkFrames) {
        assert.equal(before.length, count * groups.length * (name === 'retry' ? names.length - 1 : 1));
        assert.equal(after.length, before.length);
      }
      const median = Math.ceil(before.length / 2) - 1;
      const tail = Math.ceil(before.length * 0.95) - 1;
      const percentiles = list => [list[median], list[tail]].map(value => value.toFixed(2)).join('/');
      console.log(length, name, percentiles(before), '->', percentiles(after),
        'p50', (before[median] / after[median]).toFixed(2) + 'x');
    }
  }
}

run().catch(err => { console.error(err.message); process.exitCode = 1; });
