const { test } = require('node:test');
const assert = require('node:assert/strict');
const { flush, start } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

const day = 86_400_000;
const today = Date.UTC(2024, 1, 28);
const path = 'Downloads/Glance-review-calendar.ics';
function snapshot(counts, start = today) {
  const forecast = Array.from({ length: 14 }, (_, i) => ({
    date: new Date(start + i * day).toISOString().slice(0, 10), due: counts[i] ?? 0,
  }));
  return { total: 40, due: counts[0] ?? 0, forecast, tags: {}, word: 'synthetic-private-word' };
}

async function openStats(read, save, ui_lang, { now = () => today + 1234, ...handlers } = {}) {
  const { id } = await start('index', { ui_lang }, {
    lexicon_list: () => [], vocabulary_stats: read, export_review_calendar: save, ...handlers,
  }, undefined, undefined, { Date: class extends Date { static now() { return now(); } } });
  await id('lex-stats-open').click();
  return { id, button: id('stats-download-ics'), notice: id('stats-calendar-message') };
}

function events(ics) {
  assert.match(ics, /^BEGIN:VCALENDAR\r\nVERSION:2\.0\r\nPRODID:[^\r\n]+\r\n/);
  assert.ok(ics.endsWith('END:VEVENT\r\nEND:VCALENDAR\r\n'));
  assert.doesNotMatch(ics.replaceAll('\r\n', ''), /[\r\n]|synthetic-private-word/);
  assert.ok(ics.split('\r\n').every(line => Buffer.byteLength(line) <= 75));
  const blocks = [...ics.matchAll(/BEGIN:VEVENT\r\n([\s\S]*?)END:VEVENT\r\n/g)].map(m => m[1]);
  assert.equal(ics.match(/BEGIN:VEVENT/g).length, blocks.length);
  assert.equal(ics.match(/END:VEVENT/g).length, blocks.length);
  assert.equal(new Set(blocks.map(b => b.match(/^UID:(.+)$/m)[1])).size, blocks.length);
  return blocks.map(block => {
    assert.match(block, /^DTSTAMP:\d{8}T\d{6}Z$/m);
    assert.match(block, /^TRANSP:TRANSPARENT$/m);
    return [
      block.match(/^DTSTART;VALUE=DATE:(\d{8})$/m)[1],
      block.match(/^DTEND;VALUE=DATE:(\d{8})$/m)[1],
      block.match(/^SUMMARY:(.+)$/m)[1],
    ];
  });
}

for (const [i, locale] of ['en', 'zh-CN', 'zh-TW'].entries()) {
  test(locale + ' · calendar skips empty dates, crosses leap day and includes day 14', async () => {
    const data = snapshot({ 0: 3, 1: 1, 13: 12 });
    let args;
    const { id, button, notice } = await openStats(() => data, payload => { args = payload; return path; }, locale);
    assert.equal(id('stats-calendar').hidden, false);
    assert.equal(id('stats-calendar-title').textContent, messages.statsCalendarTitle[i]);
    assert.equal(button.textContent, messages.statsDownloadIcs[i]);
    assert.equal(button.getAttribute('aria-describedby'), 'stats-calendar-message');
    assert.equal(notice.textContent, messages.statsCalendarNote[i]);
    assert.equal(button.disabled, false);
    assert.equal(id('stats-download-csv').disabled, true); // No review history in this snapshot.
    assert.equal(id('stats-forecast-days').children.length, 7);
    await button.click();
    assert.deepEqual(Object.keys(args), ['ics']);
    assert.deepEqual(events(args.ics), [
      ['20240228', '20240229', ['Glance · 3 words due', 'Glance · 3 个词到期', 'Glance · 3 個詞到期'][i]],
      ['20240229', '20240301', ['Glance · 1 word due', 'Glance · 1 个词到期', 'Glance · 1 個詞到期'][i]],
      ['20240312', '20240313', ['Glance · 12 words due', 'Glance · 12 个词到期', 'Glance · 12 個詞到期'][i]],
    ]);
    assert.equal(notice.textContent, messages.exported[i].replace('{path}', path));
    assert.equal(button.disabled, false);
  });

  test(locale + ' · week two alone enables download, zero days and an empty book disable it', async () => {
    let data = snapshot({ 7: 2 }), writes = 0;
    const { id, button, notice } = await openStats(() => data, () => { writes++; return path; }, locale);
    assert.equal(id('stats-forecast-empty').hidden, false);
    assert.equal(button.disabled, false);
    await button.click();
    assert.equal(writes, 1);
    for (const total of [40, 0]) {
      data = { ...snapshot({}), total };
      await id('stats-refresh').click();
      assert.equal(id('stats-calendar').hidden, false);
      assert.equal(button.disabled, true);
      assert.equal(notice.textContent, messages.statsCalendarEmpty[i]);
      await button.click();
      assert.equal(writes, 1);
    }
  });
}

for (const [locale, i] of [['zh-CN', 1], ['zh-TW', 2]]) {
  for (const { key, disabled = false, error = false, save } of [
    { key: 'statsCalendarEmpty', disabled: true },
    { key: 'statsCalendarIncomplete', disabled: true, error: true },
    { key: 'statsCalendarNote' },
    { key: 'statsCalendarBusy', disabled: true, save: 'pending' },
    { key: 'statsCalendarFailed', error: true, save: 'fail' },
    { key: 'exported', save: 'success' },
  ]) {
    test(locale + ' · delayed get_config translates ' + key + ' without refreshing', async () => {
      const config = Promise.withResolvers();
      const download = Promise.withResolvers();
      const data = snapshot(key === 'statsCalendarEmpty' ? {} : { 0: 2 });
      if (key === 'statsCalendarIncomplete') data.forecast.length = 7;
      let reads = 0, writes = 0;
      const { button, notice } = await openStats(() => { reads++; return data; }, () => {
        writes++;
        if (save === 'fail') throw Error('synthetic');
        return save === 'pending' ? download.promise : path;
      }, undefined, { get_config: () => config.promise });

      let pending;
      if (save === 'pending') pending = button.click();
      else if (save) await button.click();
      function check(column) {
        assert.equal(button.textContent, messages.statsDownloadIcs[column]);
        assert.equal(notice.textContent, messages[key][column].replace('{path}', path));
        assert.equal(button.disabled, disabled);
        assert.equal(notice.classList.contains('error'), error);
      }
      check(0);
      config.resolve({ ui_lang: locale });
      await flush();
      check(i);
      if (save === 'pending') {
        const repeat = button.click();
        assert.equal(writes, 1);
        download.resolve(path);
        await pending;
        await repeat;
        assert.equal(notice.textContent, messages.exported[i].replace('{path}', path));
        assert.equal(button.disabled, false);
      }
      assert.equal(reads, 1);
      assert.equal(writes, save ? 1 : 0);
    });
  }
}

test('default English · incomplete calendars never export or hide a usable first week', async () => {
  let data = snapshot({ 0: 2 }), writes = 0;
  const { id, button, notice } = await openStats(() => data, () => { writes++; return path; });
  assert.equal(button.textContent, 'Download .ics');
  for (const invalid of [null, { due: -1 }, { due: 0.5 }, { due: 40 }, { date: '2024-02-30' }, { date: '2024-03-11' }]) {
    data = snapshot({ 0: 2 });
    if (invalid) Object.assign(data.forecast[13], invalid);
    else data.forecast.length = 7;
    await id('stats-refresh').click();
    assert.equal(id('stats-forecast-days').children.length, 7);
    assert.equal(button.disabled, true);
    assert.equal(notice.textContent, messages.statsCalendarIncomplete[0]);
    await button.click();
  }
  assert.equal(writes, 0);
});

test('all 14 days export across New Year while the chart stays at seven and history exports stay independent', async () => {
  const start = Date.UTC(2026, 11, 31);
  const data = snapshot(Array(14).fill(1), start);
  const history = Array.from({ length: 30 }, (_, i) => ({
    date: new Date(start - (29 - i) * day).toISOString().slice(0, 10), reviewed: 0,
  }));
  Object.assign(data, {
    daily_goal: 15, current_streak: 0, best_streak: 0,
    today: { reviewed: 0 }, last_7: { reviewed: 0 }, last_30: { reviewed: 0 },
    recent_reviews: history.slice(-7), review_heatmap: history,
  });
  let contents;
  const { id, button } = await openStats(() => data, ({ ics }) => { contents = ics; return path; }, 'en', { now: () => start });
  const csv = id('stats-download-csv');
  assert.equal(csv.disabled, false);
  assert.equal(id('stats-forecast-days').children.length, 7);
  const download = button.click();
  assert.ok(button.disabled && csv.disabled);
  await download;
  const rows = events(contents);
  assert.equal(rows.length, 14);
  assert.deepEqual(rows[0], ['20261231', '20270101', 'Glance · 1 word due']);
  assert.deepEqual(rows[13], ['20270113', '20270114', 'Glance · 1 word due']);
  assert.equal(csv.disabled, false);
  data.forecast = snapshot({}, start).forecast;
  data.due = 0;
  await id('stats-refresh').click();
  assert.equal(button.disabled, true);
  assert.equal(csv.disabled, false);
  assert.equal(id('stats-copy-markdown').disabled, false);
});

test('a click after UTC midnight exports the refreshed year, never the previous snapshot', async () => {
  let now = Date.UTC(2026, 11, 31, 23, 59, 59), reads = 0;
  const writes = [];
  const { button, notice } = await openStats(() => {
    reads++;
    return snapshot(reads === 1 ? { 0: 1 } : reads === 2 ? { 0: 4 } : {}, now);
  }, ({ ics }) => { writes.push(ics); return path; }, undefined, { now: () => now });
  now += 1000;
  await button.click();
  assert.deepEqual(events(writes[0]), [['20270101', '20270102', 'Glance · 4 words due']]);
  now += day;
  await button.click();
  assert.equal(reads, 3);
  assert.equal(writes.length, 1);
  assert.equal(button.disabled, true);
  assert.equal(notice.textContent, messages.statsCalendarEmpty[0]);
});

test('calendar failure recovers, repeated clicks and a stale completion cannot overwrite refresh', async () => {
  let data = snapshot({ 8: 4 }), resolve, writes = 0;
  const { id, button, notice } = await openStats(() => data, () => {
    if (++writes === 1) throw Error('synthetic');
    return new Promise(done => { resolve = done; });
  }, 'zh-TW');
  await button.click();
  assert.equal(notice.textContent, messages.statsCalendarFailed[2]);
  assert.equal(button.disabled, false);
  const pending = button.click();
  assert.equal(notice.textContent, messages.statsCalendarBusy[2]);
  assert.equal(button.disabled, true);
  await button.click();
  assert.equal(writes, 2);
  data = snapshot({});
  await id('stats-refresh').click();
  resolve(path);
  await pending;
  assert.equal(notice.textContent, messages.statsCalendarEmpty[2]);
  assert.equal(button.disabled, true);
});
