const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

const forecast = (counts, offset = 0) => counts.map((due, index) => ({
  date: new Date(Date.UTC(2026, 11, 31 + offset + index)).toISOString().slice(0, 10), due,
}));
const noDue = forecast([0, 0, 0, 0, 0, 0, 0]);
const sample = {
  total: 20, mastered: 9, learning: 6, due: 3, archived: 2,
  today: { added: 1, reviewed: 4 },
  last_7: { added: 5, reviewed: 18 },
  last_30: { added: 11, reviewed: 54 },
};
const empty = {
  total: 0, mastered: 0, learning: 0, due: 0, archived: 0,
  forecast: noDue,
  today: { added: 0, reviewed: 0 },
  last_7: { added: 0, reviewed: 0 },
  last_30: { added: 0, reviewed: 0 },
};
const app = (read, ui_lang) => start('index', { ui_lang }, {
  lexicon_list: () => [], vocabulary_stats: read,
});

const trendDays = () => Array.from({ length: 30 }, (_, i) => ({
  date: new Date(Date.UTC(2026, 11, 1 + i)).toISOString().slice(0, 10),
  added: i === 24 ? 2 : 0, mastered: i === 28 ? 1 : 0, reviewed: i === 29 ? 3 : 0,
}));

for (const [i, locale] of ['en', 'zh-CN', 'zh-TW'].entries()) {
  test(locale + ' · vocabulary trend switches between 7 and 30 UTC days and explains empty data', async () => {
    const data = { ...sample, activity_trend: trendDays() };
    const { id } = await app(() => data, locale);
    await id('lex-stats-open').click();
    assert.equal(id('stats-trend-title').textContent, messages.statsTrendTitle[i]);
    assert.equal(id('stats-trend').hidden, false);
    assert.equal(id('stats-trend-empty').hidden, true);
    assert.equal(id('stats-trend-table').hidden, false);
    assert.equal(id('stats-trend-rows').children.length, 7);
    assert.equal(id('stats-trend-rows').lastElementChild.children[3].textContent, '3');
    assert.equal(id('stats-trend-7').getAttribute('aria-pressed'), 'true');
    id('stats-trend-30').click();
    assert.equal(id('stats-trend-rows').children.length, 30);
    assert.equal(id('stats-trend-30').getAttribute('aria-pressed'), 'true');
    assert.equal(id('stats-trend-7').getAttribute('aria-pressed'), 'false');
    const emptyData = { ...empty, activity_trend: trendDays().map(day => ({ ...day, added: 0, mastered: 0, reviewed: 0 })) };
    const reads = [data, emptyData];
    const refreshed = await app(() => reads.shift(), locale);
    await refreshed.id('lex-stats-open').click();
    await refreshed.id('stats-refresh').click();
    assert.equal(refreshed.id('stats-trend-empty').textContent, messages.statsTrendEmpty[i]);
    assert.equal(refreshed.id('stats-trend-empty').hidden, false);
    assert.equal(refreshed.id('stats-trend-table').hidden, true);
  });
}

for (const [column, locale] of ['en', 'zh-CN', 'zh-TW'].entries()) {
  test(locale + ' · vocabulary stats use a fresh full snapshot, with keyboard and button return', async () => {
    let reads = 0;
    const { id, document, keydown } = await app(() => { reads++; return sample; }, locale);
    await id('btn-book').click();
    assert.equal(reads, 0);
    id('lex-search').value = 'no matches';
    id('lex-search').oninput();
    assert.equal(id('lex-stats-open').textContent, messages.statsButton[column]);
    await id('lex-stats-open').click();
    assert.equal(id('view-lexicon').hidden, true);
    assert.equal(id('view-stats').hidden, false);
    assert.equal(document.activeElement, id('stats-back'));
    assert.equal(id('stats-title').textContent, messages.statsTitle[column]);
    assert.equal(id('stats-forecast').hidden, true, 'older snapshots have no forecast');
    assert.equal(id('view-stats').getAttribute('aria-label'), messages.statsTitle[column]);
    assert.equal(id('stats-content').hidden, false);
    assert.equal(id('stats-empty').hidden, true);
    assert.equal(id('stats-error').hidden, true);
    assert.equal(id('stats-loading').hidden, true);
    assert.equal(id('stats-total').textContent, '20');
    for (const name of ['mastered', 'learning', 'due', 'archived']) {
      assert.equal(id('stats-' + name).textContent, String(sample[name]));
      assert.equal(id('bar-' + name).style.flexGrow, String(sample[name]));
    }
    for (const period of ['today', 'last_7', 'last_30']) {
      for (const metric of ['added', 'reviewed']) {
        assert.equal(id('stats-' + period + '-' + metric).textContent, String(sample[period][metric]));
      }
    }
    keydown('Escape');
    await flush();
    assert.equal(id('view-stats').hidden, true);
    assert.equal(document.activeElement, id('lex-stats-open'));
    assert.equal(id('lex-search').value, 'no matches');
    await id('lex-stats-open').click();
    await id('stats-back').click();
    assert.equal(document.activeElement, id('lex-stats-open'));
    assert.equal(reads, 2);
  });

  test(locale + ' · seven UTC dates, proportional bars and distinct forecast states on refresh', async () => {
    const counts = [4, 0, 2, 0, 1, 0, 2];
    const days = forecast(counts);
    const results = [
      { ...sample, forecast: days },
      { ...sample, learning: 9, due: 0, forecast: noDue },
      { ...sample, learning: 9, due: 0, forecast: forecast([0, 1, 0, 0, 0, 0, 0], 1) },
      empty,
    ];
    const { id } = await app(() => results.shift(), locale);
    await id('lex-stats-open').click();
    const list = id('stats-forecast-days');
    assert.equal(id('stats-due').textContent, '3');
    assert.equal(id('stats-forecast').hidden, false);
    assert.equal(id('stats-forecast-title').textContent, messages.statsForecast[column]);
    assert.equal(id('stats-forecast-note').textContent, messages.statsForecastNote[column]);
    assert.equal(id('stats-forecast-note').hidden, false);
    assert.equal(id('stats-forecast-empty').hidden, true);
    assert.equal(list.hidden, false);
    assert.equal(list.children.length, 7);
    for (const [index, row] of list.children.entries()) {
      const [time, track, count] = row.children;
      const date = index === 0 ? (column ? '12月31日' : 'Dec 31') : (column ? '1月' + index + '日' : 'Jan ' + index);
      assert.equal(time.getAttribute('datetime'), days[index].date);
      assert.equal(time.textContent, index ? date : messages.statsForecastToday[column].replace('{date}', date));
      assert.equal(track.getAttribute('aria-hidden'), 'true');
      assert.equal(track.firstElementChild.style.width, counts[index] * 25 + '%');
      assert.equal(count.textContent, String(counts[index]));
    }

    await id('stats-refresh').click();
    assert.equal(id('stats-empty').hidden, true);
    assert.equal(id('stats-forecast').hidden, false);
    assert.equal(id('stats-forecast-empty').hidden, false);
    assert.equal(id('stats-forecast-empty').textContent, messages.statsForecastEmpty[column]);
    assert.equal(id('stats-forecast-note').hidden, true);
    assert.equal(list.hidden, true);
    assert.equal(list.children.length, 0);

    await id('stats-refresh').click();
    assert.equal(id('stats-forecast-empty').hidden, true);
    assert.equal(list.hidden, false);
    assert.equal(list.children.length, 7);
    assert.equal(list.firstElementChild.firstElementChild.getAttribute('datetime'), '2027-01-01');
    assert.equal(list.firstElementChild.lastElementChild.textContent, '0');
    assert.equal(list.children[1].lastElementChild.textContent, '1');
    await id('stats-refresh').click();
    assert.equal(id('stats-empty').hidden, false);
    assert.equal(id('stats-forecast').hidden, true);
    assert.equal(list.children.length, 0);
  });

  test(locale + ' · distinguish load failure, empty book and retained review history', async () => {
    let reads = 0;
    const { id } = await app(() => {
      if (!reads++) throw new Error('private detail');
      return reads === 2 ? empty : { ...empty, last_30: { added: 0, reviewed: 8 } };
    }, locale);
    await id('lex-stats-open').click();
    assert.equal(id('stats-error').hidden, false);
    assert.equal(id('stats-error').textContent, messages.statsError[column]);
    assert.equal(id('stats-empty').hidden, true);
    await id('stats-refresh').click();
    assert.equal(id('stats-error').hidden, true);
    assert.equal(id('stats-empty').hidden, false);
    assert.equal(id('stats-empty').textContent, messages.statsEmpty[column]);
    assert.equal(id('stats-content').hidden, true);
    await id('stats-refresh').click();
    assert.equal(id('stats-empty').hidden, false);
    assert.equal(id('stats-content').hidden, false);
    assert.equal(id('stats-total').textContent, '0');
    assert.equal(id('stats-forecast').hidden, true);
    assert.equal(id('stats-last_30-reviewed').textContent, '8');
  });
}

test('default English stats stay readable if a forecast is missing or incomplete', async () => {
  const days = forecast([3, 0, 0, 0, 0, 0, 0]);
  let snapshot = { ...sample, forecast: days };
  const { id } = await app(() => snapshot);
  await id('lex-stats-open').click();
  assert.equal(id('stats-forecast-title').textContent, messages.statsForecast[0]);
  assert.equal(id('stats-forecast-days').firstElementChild.firstElementChild.textContent, 'Today · Dec 31');
  for (const data of [undefined, days.slice(1), [...days.slice(1), null], [{ date: 'invalid', due: 1 }, ...days.slice(1)]]) {
    snapshot = { ...sample, forecast: data };
    await id('stats-refresh').click();
    assert.equal(id('stats-forecast').hidden, true);
    assert.equal(id('stats-forecast-days').children.length, 0);
    assert.equal(id('stats-error').hidden, true);
    assert.equal(id('stats-content').hidden, false);
    assert.equal(id('stats-last_30-reviewed').textContent, '54');
  }
});

test('stale stats cannot replace a refresh or a reopened page', async () => {
  let resolve, reject;
  const results = [
    new Promise(done => { resolve = done; }),
    new Promise((_, fail) => { reject = fail; }),
    { ...sample, forecast: forecast([3, 0, 0, 0, 0, 0, 0]) },
  ];
  const { id } = await app(() => results.shift(), 'en');
  const old = id('lex-stats-open').click();
  assert.equal(id('stats-loading').hidden, false);
  await id('stats-back').click();
  const slow = id('lex-stats-open').click();
  await id('stats-refresh').click();
  resolve(empty);
  await old;
  reject(new Error('late'));
  await slow;
  assert.equal(id('stats-error').hidden, true);
  assert.equal(id('stats-empty').hidden, true);
  assert.equal(id('stats-total').textContent, '20');
  assert.equal(id('stats-forecast-days').firstElementChild.lastElementChild.textContent, '3');
  assert.equal(id('stats-content').hidden, false);
});
