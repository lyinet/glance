const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

const day = 86_400_000;
const leapEve = Date.UTC(2024, 1, 28, 23, 59, 59);
const date = at => new Date(at).toISOString().slice(0, 10);
function snapshot(at = leapEve, counts = [5, 0, 1, 0, 2, 0, 3, 17], length = 14) {
  // Due now can be lower than the first bar, which also includes later today.
  return {
    total: 40, due: Math.min(2, counts[0] || 0), tags: {}, word: 'synthetic-private-word',
    forecast: Array.from({ length }, (_, i) => ({ date: date(at + i * day), due: counts[i] ?? 0 })),
  };
}

async function openStats(read, copy, { ui_lang, now = () => leapEve, browser, ...handlers } = {}) {
  const app = await start('index', { ui_lang }, {
    lexicon_list: () => [], vocabulary_stats: read, copy, ...handlers,
  }, undefined, undefined, { ...browser, Date: class extends Date { static now() { return now(); } } });
  await app.id('lex-stats-open').click();
  return { ...app, button: app.id('stats-forecast-copy'), status: app.id('stats-forecast-copy-status') };
}

const headers = ['| Date (UTC) | Words due |', '| 日期（UTC） | 到期词数 |', '| 日期（UTC） | 到期詞數 |'];
const sums = ['| 7-day total | 11 |', '| 7 天合计 | 11 |', '| 7 天合計 | 11 |'];
const rows = [
  '| 2024-02-28 | 5 |', '| 2024-02-29 | 0 |', '| 2024-03-01 | 1 |', '| 2024-03-02 | 0 |',
  '| 2024-03-03 | 2 |', '| 2024-03-04 | 0 |', '| 2024-03-05 | 3 |',
];

for (const [i, ui_lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  const locale = ui_lang || 'default English';
  test(locale + ' · copies exactly the visible seven UTC days, zeros, sum and overdue rule', async () => {
    let reads = 0;
    const writes = [];
    const { id, button, status, keydown } = await openStats(() => { reads++; return snapshot(); },
      args => writes.push(args), { ui_lang });
    assert.equal(button.textContent, messages.statsCopyMarkdown[i]);
    assert.equal(button.getAttribute('aria-labelledby'), 'stats-forecast-copy stats-forecast-title');
    assert.equal(button.getAttribute('aria-describedby'), status.id);
    assert.equal(status.getAttribute('role'), 'status');
    assert.equal(button.disabled, false);
    assert.equal(id('stats-copy-markdown').disabled, true);
    assert.equal(id('stats-due').textContent, '2');
    const bars = id('stats-forecast-days').children;
    assert.deepEqual(bars.map(bar => '| ' + bar.firstElementChild.getAttribute('datetime') +
      ' | ' + bar.lastElementChild.textContent + ' |'), rows);
    button.focus();
    keydown('Enter');
    await flush();
    assert.equal(reads, 1);
    assert.equal(writes.length, 1);
    assert.deepEqual(Object.keys(writes[0]), ['text']);
    assert.equal(writes[0].text, [
      '# ' + messages.statsForecast[i], '', headers[i], '| --- | --- |', ...rows, sums[i], '',
      messages.statsForecastNote[i], '',
    ].join('\n'));
    assert.equal(status.textContent, messages.statsForecastCopied[i]);
    assert.equal(id('stats-export-message').textContent, messages.statsExportIncomplete[i]);
    assert.equal(id('stats-calendar-message').textContent, messages.statsCalendarNote[i]);
  });

  test(locale + ' · retry a failed copy, then refuse an empty first week and stale dates', async () => {
    let data = snapshot(), writes = 0;
    const { id, button, status } = await openStats(() => data, () => {
      if (++writes === 1) throw Error('synthetic');
    }, { ui_lang });
    await button.click();
    assert.equal(status.textContent, messages.copyFailed[i]);
    assert.ok(status.classList.contains('error'));
    await button.click();
    assert.equal(status.textContent, messages.statsForecastCopied[i]);
    assert.ok(!status.classList.contains('error'));

    data = snapshot(leapEve, { 7: 4 });
    await id('stats-refresh').click();
    assert.equal(id('stats-download-ics').disabled, false);
    assert.equal(id('stats-forecast-empty').hidden, false);
    assert.equal(status.textContent, '');
    assert.ok(button.disabled);
    await button.onclick();
    for (const offset of [-day, day]) {
      data = snapshot(leapEve + offset);
      await id('stats-refresh').click();
      assert.ok(button.disabled);
      assert.equal(status.textContent, messages.statsForecastStale[i]);
      await button.onclick();
    }
    assert.equal(writes, 2);
  });
}

test('a valid first week works alone, invalid weeks and empty wordbooks retire the snapshot', async () => {
  let data = snapshot();
  const writes = [];
  const { id, button, status } = await openStats(() => data, ({ text }) => writes.push(text));
  for (const length of [7, 14]) {
    data = snapshot(leapEve, [0, 0, 0, 0, 0, 0, 6], length);
    if (length === 14) data.forecast[7] = null;
    await id('stats-refresh').click();
    assert.equal(id('stats-download-ics').disabled, true);
    await button.click();
    assert.match(writes.at(-1), /\| 2024-03-05 \| 6 \|\n\| 7-day total \| 6 \|/);
  }
  const good = snapshot();
  const replaceDay = (index, value) => good.forecast.map((day, i) => i === index ? value : day);
  for (const invalid of [
    { total: 0 }, { total: 10 }, { total: null }, { forecast: undefined },
    { forecast: good.forecast.slice(0, 6) }, { forecast: replaceDay(4, null) },
    ...[{ due: -1 }, { due: 1.5 }, { due: '2' }, { due: Number.MAX_SAFE_INTEGER + 1 },
      { date: '2024-02-30' }, { date: '2024-03-02' }].map(change => ({
      forecast: replaceDay(2, { ...good.forecast[2], ...change }),
    })),
  ]) {
    data = { ...good, ...invalid };
    await id('stats-refresh').click();
    assert.ok(button.disabled && id('stats-forecast').hidden);
    assert.equal(status.textContent, '');
    assert.equal(id('stats-forecast-days').children.length, 0);
    await button.onclick();
  }
  assert.equal(writes.length, 2);
});

test('a seven-day snapshot with no due words can become copyable at the UTC midnight timer', async () => {
  let now = leapEve, reads = 0, timer;
  const writes = [];
  const { id, button } = await openStats(() => snapshot(now, ++reads === 1 ? [] : { 6: 1 }, 7),
    ({ text }) => writes.push(text), { now: () => now, browser: {
      setTimeout(callback, delay) {
        if (delay === 1000) timer = callback;
        return 1;
      },
    } });
  assert.ok(button.disabled);
  assert.equal(id('stats-forecast-empty').hidden, false);
  assert.equal(id('stats-download-ics').disabled, true);
  assert.equal(typeof timer, 'function');
  now += 1000;
  await timer();
  assert.equal(reads, 2);
  assert.equal(writes.length, 0);
  assert.equal(button.disabled, false);
  await button.click();
  assert.equal(reads, 2);
  assert.match(writes[0], /\| 2024-02-29 \| 0 \|/);
  assert.match(writes[0], /\| 2024-03-06 \| 1 \|\n\| 7-day total \| 1 \|/);
});

test('a forecast-only click after midnight refreshes first and refuses stale, empty or failed reads', async () => {
  let now = Date.UTC(2026, 11, 31, 23, 59, 59), reads = 0;
  const writes = [];
  const { id, button, status } = await openStats(() => {
    reads++;
    if (reads === 3) return snapshot(now - day, [8], 7);
    if (reads === 5) return snapshot(now, [], 7);
    if (reads === 7) throw Error('synthetic');
    return snapshot(now, [reads], 7);
  }, ({ text }) => writes.push(text), { now: () => now });
  now += 1000;
  await button.click();
  assert.match(writes[0], /\| 2027-01-01 \| 2 \|/);
  assert.doesNotMatch(writes[0], /2026-12-31/);
  now += day;
  await button.click();
  assert.equal(status.textContent, messages.statsForecastStale[0]);
  await id('stats-refresh').click();
  now += day;
  await button.click();
  assert.ok(button.disabled);
  await id('stats-refresh').click();
  now += day;
  await button.click();
  assert.equal(id('stats-error').hidden, false);
  assert.ok(button.disabled);
  assert.equal(status.textContent, '');
  assert.equal(reads, 7);
  assert.equal(writes.length, 1);
});

test('a clock correction back across UTC midnight refreshes before copying', async () => {
  let now = Date.UTC(2028, 0, 1, 0, 0, 1), reads = 0;
  const writes = [];
  const { button } = await openStats(() => snapshot(now, [++reads], 7),
    ({ text }) => writes.push(text), { now: () => now });
  now -= 3000;
  await button.click();
  assert.equal(reads, 2);
  assert.equal(writes.length, 1);
  assert.match(writes[0], /\| 2027-12-31 \| 2 \|/);
});

test('a clock correction during the midnight refresh aborts the pending copy', async () => {
  let now = leapEve, reads = 0, writes = 0, refresh;
  const { button, id } = await openStats(() => {
    const data = snapshot(now, [++reads], 7);
    if (reads === 2) now -= 3000;
    return data;
  }, () => { writes++; }, {
    now: () => now,
    browser: { setTimeout(fn, delay) { if (delay === 0) refresh = fn; return 1; } },
  });
  now += 3000;
  await button.click();
  assert.equal(reads, 2);
  assert.equal(writes, 0);
  await refresh();
  assert.equal(reads, 3);
  assert.equal(id('stats-forecast-days').firstElementChild.firstElementChild.getAttribute('datetime'), '2024-02-28');
  assert.equal(writes, 0);
});

test('a clipboard reply after the UTC date moves back refreshes without a second write', async () => {
  let now = Date.UTC(2028, 0, 1, 0, 0, 1), reads = 0, writes = 0;
  const { id, button, status } = await openStats(() => snapshot(now, [++reads], 7), () => {
    writes++;
    now -= 3000;
  }, { now: () => now });
  await button.click();
  assert.equal(reads, 2);
  assert.equal(writes, 1);
  assert.equal(status.textContent, '');
  assert.equal(id('stats-forecast-days').firstElementChild.firstElementChild.getAttribute('datetime'), '2027-12-31');
});

test('a superseded midnight read cannot copy either snapshot or displace the new result', async () => {
  let now = leapEve, reads = 0, finish;
  const writes = [];
  const { id, button } = await openStats(() => ++reads === 2
    ? new Promise(resolve => { finish = resolve; }) : snapshot(now, [reads], 7),
  ({ text }) => writes.push(text), { now: () => now });
  now += 1000;
  const pending = button.click();
  assert.ok(button.disabled);
  await button.onclick();
  await id('stats-refresh').click();
  finish(snapshot(now, [9]));
  await pending;
  assert.equal(writes.length, 0);
  await button.click();
  assert.equal(reads, 3);
  assert.match(writes[0], /\| 2024-02-29 \| 3 \|/);
});

for (const leave of [false, true]) {
  test('an old clipboard reply cannot replace a newer copy after ' + (leave ? 'reopening' : 'refreshing'), async () => {
    let reads = 0, writes = 0, finish;
    const { id, button, status } = await openStats(() => snapshot(leapEve, [++reads]), () => {
      if (++writes === 1) return new Promise((resolve, reject) => {
        finish = () => leave ? reject(Error('synthetic')) : resolve();
      });
      if (!leave) throw Error('synthetic');
    });
    const pending = button.click();
    assert.ok(button.disabled);
    assert.equal(status.textContent, messages.statsForecastCopying[0]);
    await button.onclick();
    if (leave) {
      await id('stats-back').click();
      await button.onclick();
      await id('lex-stats-open').click();
    } else await id('stats-refresh').click();
    assert.equal(status.textContent, '');
    await button.click();
    finish();
    await pending;
    assert.equal(status.textContent, leave ? messages.statsForecastCopied[0] : messages.copyFailed[0]);
    assert.equal(status.classList.contains('error'), !leave);
    assert.equal(writes, 2);
  });
}

test('copy shares the export lock and a midnight reply preserves goal edits without replaying', async () => {
  let now = leapEve, reads = 0, writes = 0, finish;
  const { id, button, status } = await openStats(() => {
    const history = Array.from({ length: 30 }, (_, i) => ({ date: date(now + (i - 29) * day), reviewed: 0 }));
    return {
      ...snapshot(now, [++reads]), daily_goal: 15, current_streak: 0, best_streak: 0,
      today: { reviewed: 0 }, last_7: { reviewed: 0 }, last_30: { reviewed: 0 },
      recent_reviews: history.slice(-7), review_heatmap: history,
      untagged: { active: 40, due: reads, mastered: 0, archived: 0, reviews: 0, correct: 0 },
    };
  }, () => {
    writes++;
    return new Promise(resolve => { finish = resolve; });
  }, { now: () => now });
  const buttons = [button, id('stats-mastery-copy'), id('stats-copy-markdown'),
    id('stats-download-ics'), id('stats-download-csv')];
  assert.ok(buttons.every(b => !b.disabled));
  const pending = button.click();
  assert.ok(buttons.every(b => b.disabled));
  await id('stats-mastery-copy').onclick();
  id('stats-goal-edit').click();
  id('stats-goal-input').value = '27';
  now += 1000;
  finish();
  await pending;
  assert.equal(reads, 2);
  assert.equal(status.textContent, '');
  assert.equal(id('stats-forecast-days').firstElementChild.lastElementChild.textContent, '2');
  assert.equal(id('stats-goal-editor').hidden, false);
  assert.equal(id('stats-goal-input').value, '27');
  assert.ok(buttons.every(b => b.disabled));
  await button.onclick();
  assert.equal(writes, 1);
  id('stats-goal-cancel').click();
  assert.ok(buttons.every(b => !b.disabled));
});

test('late language preference relabels the bars, progress and next copy without a second read', async () => {
  let configure, finish, reads = 0;
  const writes = [];
  const { id, button, status } = await openStats(() => { reads++; return snapshot(); }, ({ text }) => {
    writes.push(text);
    if (writes.length === 1) return new Promise(resolve => { finish = resolve; });
  }, { get_config: () => new Promise(resolve => { configure = resolve; }) });
  const pending = button.click();
  configure({ ui_lang: 'zh-TW' });
  await flush();
  assert.equal(status.textContent, messages.statsForecastCopying[2]);
  assert.equal(button.textContent, messages.statsCopyMarkdown[2]);
  const bars = id('stats-forecast-days').children;
  assert.equal(bars.length, 7);
  assert.match(bars[0].firstElementChild.textContent, /^今天/);
  finish();
  await pending;
  assert.equal(status.textContent, messages.statsForecastCopied[2]);
  await button.click();
  assert.deepEqual(writes.map(text => text.split('\n')[2]), [headers[0], headers[2]]);
  assert.equal(reads, 1);
});
