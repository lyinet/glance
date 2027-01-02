const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

const now = Date.UTC(2026, 11, 31, 23, 59);
const date = i => new Date(now + 86400000 * i).toISOString().slice(0, 10);
function data() {
  const days = Array.from({ length: 30 }, (_, i) => ({
    date: date(i), due: [0, 6, 7, 13, 14, 29].includes(i) ? 1 : 0,
    risk: [6, 7, 14, 29].includes(i) ? 1 : 0,
  }));
  return {
    total: 10, archived: 1, mastered: 1, learning: 8, due: 0, tags: {},
    retention: { bands: [2, 3, 1, 2, 1], days },
  };
}
const app = (ui_lang, vocabulary_stats) => start('index', { ui_lang }, {
  vocabulary_stats, lexicon_list: () => [],
}, undefined, undefined, { Date: class extends Date { static now() { return now; } } });

for (const [i, locale] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test((locale || 'default English') + ' · mastery and forgetting windows use one read-only snapshot', async () => {
    let calls = 0;
    const original = data();
    const page = await app(locale, () => { calls++; return original; });
    const { id } = page;
    await id('lex-stats-open').click();
    assert.equal(page.locale(), locale || 'en');
    assert.equal(id('retention').hidden, false);
    assert.equal(id('retention-title').textContent, messages.retentionTitle[i]);
    assert.deepEqual(id('mastery-bands').children.map(row => row.querySelector('b').textContent), ['2','3','1','2','1']);
    for (const [n, risk, due] of [[7, 1, 2], [14, 2, 4], [30, 4, 6]]) {
      await id('risk-' + n).click();
      assert.equal(id('risk-' + n).getAttribute('aria-pressed'), 'true');
      const rows = id('risk-days').children;
      assert.equal(rows.length, n);
      assert.equal(rows[n - 1].firstElementChild.getAttribute('datetime'), date(n - 1));
      assert.equal(rows[0].lastElementChild.textContent, '0');
      assert.equal(id('retention-status').textContent, messages.riskSummary[i]
        .replace('{days}', n).replace('{risk}', risk).replace('{due}', due));
    }
    assert.equal(calls, 1);
    assert.deepEqual(original, data());
  });
}

test('mastery and forgetting handle empty, archived, legacy, invalid and failed refreshes', async () => {
  let state = data();
  const { id } = await app('en', () => { if (!state) throw Error(); return state; });
  await id('lex-stats-open').click();
  for (const archived of [0, 4]) {
    state = { ...data(), total: archived, archived, mastered: 0, learning: 0 };
    await id('stats-refresh').click();
    assert.equal(id('retention-status').textContent, messages.retentionEmpty[0]);
    assert.equal(id('risk-days').children.length, 0);
  }
  for (const invalidate of [
    s => { delete s.retention; },
    s => { s.retention.bands[0]++; },
    s => { s.retention.days[0].risk = 2; },
    s => { s.retention.days.forEach((d, i) => { d.date = date(i - 1); }); },
  ]) {
    state = data();
    invalidate(state);
    await id('stats-refresh').click();
    assert.equal(id('retention-status').textContent, messages.retentionUnavailable[0]);
    assert.equal(id('risk-window').hidden, true);
    assert.equal(id('stats-error').hidden, true);
  }
  state = null;
  await id('stats-refresh').click();
  assert.equal(id('stats-error').hidden, false);
  assert.equal(id('retention').hidden, true);
  state = data();
  state.retention.days.forEach(d => { d.risk = 0; });
  await id('stats-refresh').click();
  assert.equal(id('risk-days').querySelector('.forecast-track').firstElementChild.style.width, '0%');
});

test('mastery and forgetting discard late replies', async () => {
  let resolve;
  const delayed = new Promise(done => { resolve = done; });
  let calls = 0;
  const { id } = await app('en', () => ++calls === 1 ? delayed : data());
  const opening = id('lex-stats-open').click();
  await id('stats-refresh').click();
  resolve({ total: 0, archived: 0, tags: {} });
  await opening;
  assert.equal(id('risk-days').children.length, 7);
});
