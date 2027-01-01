const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

// March 8 in Denver spans 23 hours and parts of two UTC dates.
process.env.TZ = 'America/Denver';
const midnight = Date.UTC(2026, 2, 8, 7) / 1000;
const next = Date.UTC(2026, 2, 9, 6) / 1000;
const entry = (word, due, extra) => ({
  word, due, stage: 0, archived: false, encounters: 1, sightings: [], ...extra,
});

async function open({ ui_lang, clock = { now: midnight - 60 }, total = 50, browser,
  list = () => [entry('sample', midnight)], copy, ...handlers } = {}) {
  const reads = [], writes = [];
  const app = await start('index', { ui_lang }, {
    vocabulary_stats: () => ({
      total, learning: total, due: 0, mastered: 0, archived: 0, tags: {},
    }),
    lexicon_list(args) { reads.push(args); return list(); },
    copy(args) { writes.push(structuredClone(args)); return copy?.(); },
    ...handlers,
  }, undefined, undefined, { ...browser, Date: class extends Date { static now() { return clock.now * 1000; } } });
  await app.id('lex-stats-open').click();
  return { ...app, reads, writes, button: app.id('stats-tomorrow-copy'), status: app.id('stats-tomorrow-copy-status') };
}

const headers = [
  '| Word | Meaning | Due (local time) |',
  '| 词条 | 释义 | 到期时间（本地） |',
  '| 詞條 | 釋義 | 到期時間（本機） |',
];
for (const [i, ui_lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  const locale = ui_lang || 'default English';
  test(locale + ' · one click copies all pages for the next local date, even with nothing due now', async () => {
    const more = Array.from({ length: 31 }, (_, j) => entry('item' + j, midnight + j + 1));
    const entries = [
      entry('last', next - 1, { gloss: '  short  ', definition: 'omit', tags: ['omit'], stage: 7 }),
      entry('today', midnight - 1), entry('later', next), entry('mastered', midnight, { stage: 8 }),
      entry('invalid', String(midnight)), entry('overdue', midnight - 86401),
      entry('archived', midnight, { archived: true }), entry('zebra', midnight, { note: 'omit' }),
      ...more, entry('alpha', midnight, { gloss: ' ', definition: '  fallback  ', sightings: [{ sentence: 'omit' }] }),
    ];
    const { id, button, status, keydown, reads, writes } = await open({ ui_lang, list: () => entries });
    assert.equal(reads.length, 0);
    assert.equal(id('stats-tomorrow').hidden, false);
    assert.equal(id('stats-tomorrow-title').textContent, messages.statsTomorrow[i]);
    assert.equal(button.textContent, messages.statsCopyMarkdown[i]);
    assert.equal(button.getAttribute('aria-labelledby'), 'stats-tomorrow-copy stats-tomorrow-title');
    assert.equal(button.getAttribute('aria-describedby'), status.id);
    assert.equal(status.getAttribute('role'), 'status');
    assert.equal(status.textContent, messages.statsTomorrowHint[i]);
    assert.equal(button.disabled, false);
    assert.ok(id('stats-overdue-copy').disabled);
    button.focus();
    keydown('Enter');
    await flush();
    assert.equal(reads.length, 1);
    const summary = messages.tomorrowSummary[i].replace('{date}', '2026-03-08').replace('{total}', 34);
    assert.deepEqual(writes, [{ text: [
      '# ' + messages.statsTomorrow[i] + ' · ' + summary, '', headers[i], '| --- | --- | --- |',
      '| alpha | fallback | 00:00:00 |', '| zebra |  | 00:00:00 |',
      ...more.map(({ word }, j) => '| ' + word + ' |  | 00:00:' + String(j + 1).padStart(2, '0') + ' |'),
      '| last | short | 23:59:59 |', '',
    ].join('\n') }]);
    assert.equal(status.textContent, messages.statsTomorrowCopied[i]);
    assert.equal(button.disabled, false);
  });

  test(locale + ' · empty wordbook and empty local day preserve the clipboard', async () => {
    for (const total of [0, 2]) {
      const { button, status, reads, writes } = await open({
        ui_lang, total, list: () => [entry('today', midnight - 1), entry('later', next)],
      });
      assert.equal(button.disabled, !total);
      await button.onclick();
      assert.ok(button.disabled);
      assert.equal(status.textContent, messages.tomorrowEmpty[i]);
      assert.ok(!status.classList.contains('error'));
      await button.onclick();
      assert.equal(reads.length, total ? 1 : 0);
      assert.equal(writes.length, 0);
    }
  });
}

test('the repeated hour keeps chronological order and text cannot inject table rows or columns', async () => {
  const start = Date.UTC(2026, 10, 1, 6) / 1000;
  const { button, writes } = await open({ clock: { now: start - 1 }, list: () => [
    entry('tail', start + 25 * 3600 - 1), entry('later', start + 2 * 3600),
    entry('a|*b', start + 5400, { gloss: 'first\n| <b> & **x**' }), entry('outside', start + 25 * 3600),
  ] });
  await button.click();
  assert.deepEqual(writes[0].text.split('\n').slice(4), [
    '| a\\|\\*b | first \\| &lt;b&gt; &amp; \\*\\*x\\*\\* | 01:30:00 |',
    '| later |  | 01:00:00 |', '| tail |  | 23:59:59 |', '',
  ]);
});

test('east of UTC, a new year begins on the previous UTC date', async t => {
  process.env.TZ = 'Asia/Kathmandu';
  t.after(() => { process.env.TZ = 'America/Denver'; });
  const start = Date.UTC(2026, 11, 31, 18, 15) / 1000;
  const { button, writes } = await open({
    clock: { now: start - 1 }, list: () => [entry('old', start - 1), entry('new', start)],
  });
  await button.click();
  assert.match(writes[0].text, /2027-01-01 · 1 due\n/);
  assert.ok(writes[0].text.endsWith('| new |  | 00:00:00 |\n'));
});

test('a failed read is distinct from an empty day and Refresh retries with a fresh list', async () => {
  let result;
  const { id, button, status, writes } = await open({
    ui_lang: 'zh-CN', list() {
      if (result === undefined) throw Error('synthetic read failure');
      return result;
    },
  });
  for (result of [undefined, null, {}]) {
    await id('stats-refresh').click();
    await button.click();
    assert.equal(status.textContent, messages.tomorrowLoadFailed[1]);
    assert.ok(status.classList.contains('error'));
    assert.ok(button.disabled);
    assert.equal(writes.length, 0);
  }
  result = [entry('fresh', midnight)];
  await id('stats-refresh').click();
  await button.click();
  assert.equal(writes.length, 1);
  assert.equal(status.textContent, messages.statsTomorrowCopied[1]);
  assert.ok(!status.classList.contains('error'));
});

test('the export lock spans the read and clipboard, follows language changes and allows retry', async () => {
  const config = Promise.withResolvers(), list = Promise.withResolvers(), copy = Promise.withResolvers();
  let attempts = 0;
  const { id, button, status, reads, writes } = await open({
    get_config: () => config.promise,
    vocabulary_stats: () => ({ total: 2, due: 1, learning: 1, mastered: 0, archived: 0, tags: {} }),
    list: () => list.promise, copy: () => ++attempts === 1 ? copy.promise : undefined,
  });
  const overdue = id('stats-overdue-copy');
  assert.equal(overdue.disabled, false);
  const pending = button.click();
  await flush();
  assert.ok(button.disabled && overdue.disabled);
  assert.equal(status.textContent, messages.statsTomorrowCopying[0]);
  await button.onclick();
  await overdue.onclick();
  assert.equal(reads.length, 1);
  config.resolve({ ui_lang: 'zh-TW' });
  await flush();
  assert.equal(status.textContent, messages.statsTomorrowCopying[2]);
  assert.equal(id('stats-overdue-copy-status').textContent, messages.statsOverdueHint[2]);
  list.resolve([entry('sample', midnight)]);
  await flush();
  assert.equal(writes.length, 1);
  assert.ok(writes[0].text.includes(headers[2]));
  assert.ok(button.disabled && overdue.disabled);
  copy.reject(Error('synthetic clipboard failure'));
  await pending;
  assert.equal(status.textContent, messages.copyFailed[2]);
  assert.ok(status.classList.contains('error'));
  assert.equal(overdue.disabled, false);
  await button.click();
  assert.equal(reads.length, 2);
  assert.equal(writes.length, 2);
  assert.equal(status.textContent, messages.statsTomorrowCopied[2]);
  assert.ok(!status.classList.contains('error'));
});

test('refresh and navigation invalidate pending reads before any clipboard write', async () => {
  for (const action of ['stats-refresh', 'stats-back']) {
    const wait = Promise.withResolvers();
    let calls = 0;
    const { id, button, writes } = await open({ list: () => ++calls === 1 ? wait.promise : [] });
    const pending = button.click();
    await flush();
    await id(action).click();
    wait.resolve([entry('stale', midnight)]);
    await pending;
    assert.equal(writes.length, 0);
  }
});

test('a stale clipboard failure cannot unlock a newer export or overwrite its notice', async () => {
  const first = Promise.withResolvers(), second = Promise.withResolvers();
  let calls = 0;
  const { id, button, status } = await open({ copy: () => ++calls === 1 ? first.promise : second.promise });
  const old = button.click();
  await flush();
  await id('stats-refresh').click();
  const fresh = button.click();
  await flush();
  first.reject(Error('synthetic old failure'));
  await old;
  assert.ok(button.disabled);
  assert.equal(status.textContent, messages.statsTomorrowCopying[0]);
  second.resolve();
  await fresh;
  assert.equal(status.textContent, messages.statsTomorrowCopied[0]);
});

test('a local or UTC rollover while reading aborts the write, and a late receipt never replays it', async () => {
  for (const boundary of [midnight, Date.UTC(2026, 2, 8) / 1000]) {
    for (const during of ['list', 'copy']) {
      const clock = { now: boundary - 1 }, wait = Promise.withResolvers();
      const { button, status, writes } = await open({ clock, [during]: () => wait.promise });
      const pending = button.click();
      await flush();
      clock.now = boundary;
      wait.resolve([entry('late', midnight)]);
      await pending;
      assert.equal(writes.length, during === 'copy' ? 1 : 0);
      assert.equal(status.textContent, messages.statsTomorrowHint[0]);
      assert.equal(button.disabled, false);
    }
  }
});

test('local midnight reopens an empty day without erasing a new-day result after sleep', async () => {
  for (const delayed of [false, true]) {
    const clock = { now: midnight - 1 }, timers = new Set();
    const { id, button, status, writes } = await open({
      clock, list: () => [entry('new', next)], browser: {
        setTimeout(run, delay) { const job = { run, delay }; timers.add(job); return job; },
        clearTimeout(job) { timers.delete(job); },
      },
    });
    const local = [...timers].filter(job => job.delay === 1000);
    assert.equal(local.length, 1);
    if (!delayed) {
      await button.click();
      assert.ok(button.disabled);
      assert.equal(status.textContent, messages.tomorrowEmpty[0]);
    }
    clock.now = midnight;
    if (!delayed) local[0].run();
    assert.equal(button.disabled, false);
    await button.click();
    if (delayed) local[0].run();
    assert.equal(writes.length, 1);
    assert.match(writes[0].text, /2026-03-09 · 1 due\n/);
    assert.equal(status.textContent, messages.statsTomorrowCopied[0]);
    await id('stats-back').click();
    assert.ok(!timers.has(local[0]));
  }
});

test('a midnight refresh preserves an open goal draft and keeps exports locked until Cancel', async () => {
  const clock = { now: midnight - 1 }, wait = Promise.withResolvers();
  const recent_reviews = Array.from({ length: 7 }, (_, i) => ({
    date: new Date(Date.UTC(2026, 2, i + 2)).toISOString().slice(0, 10), reviewed: 0,
  }));
  const { id, button, reads, writes } = await open({
    clock, list: () => wait.promise,
    vocabulary_stats: () => ({
      total: 1, due: 0, learning: 1, mastered: 0, archived: 0, tags: {},
      daily_goal: 15, current_streak: 0, today: { reviewed: 0 }, recent_reviews,
    }),
  });
  const pending = button.click();
  await flush();
  await id('stats-goal-edit').click();
  id('stats-goal-input').value = '23';
  clock.now = midnight;
  wait.resolve([entry('old', midnight)]);
  await pending;
  assert.equal(id('stats-goal-editor').hidden, false);
  assert.equal(id('stats-goal-input').value, '23');
  assert.ok(button.disabled);
  await button.onclick();
  assert.equal(reads.length, 1);
  assert.equal(writes.length, 0);
  await id('stats-goal-cancel').click();
  assert.equal(button.disabled, false);
});

test('after sleep across UTC midnight the click refreshes stale stats before reading the local day', async () => {
  const clock = { now: Date.UTC(2026, 2, 8) / 1000 - 1 };
  const events = [];
  const { button, writes } = await open({
    clock, vocabulary_stats() {
      events.push('stats');
      return { total: 1, due: 0, learning: 1, mastered: 0, archived: 0, tags: {} };
    },
    list() { events.push('list'); return [entry('local', midnight)]; },
  });
  clock.now++;
  await button.click();
  assert.deepEqual(events, ['stats', 'stats', 'list']);
  assert.equal(writes.length, 1);
  assert.match(writes[0].text, /2026-03-08 · 1 due\n/);
});
