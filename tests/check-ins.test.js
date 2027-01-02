const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

function calendar(today = '2024-02-29', month = null, patches = []) {
  month ??= today.slice(0, 7);
  const [year, m] = month.split('-').map(Number);
  const length = new Date(Date.UTC(year, m, 0)).getUTCDate();
  const days = Array.from({ length }, (_, i) => {
    const date = month + '-' + String(i + 1).padStart(2, '0');
    const reviewed = date > today ? null : date === '2024-02-27' ? 5 : 0;
    const status = date > today ? 'future' : reviewed === 5 ? 'met' : date === today ? 'open'
      : patches.includes(date) ? 'makeup' : 'missed';
    return { date, goal: 5, reviewed, status };
  });
  const count = status => days.filter(d => d.status === status).length;
  const current = today === '2024-02-29' && patches.includes('2024-02-28') ? 2 : 0;
  return { today, month, days, current, best: Math.max(1, current), met: count('met'),
    made_up: count('makeup'), missed: count('missed'), limit: 2,
    remaining: today.startsWith(month) ? 2 - count('makeup') : 0 };
}

async function open(ui_lang, handlers = {}, browser = {}) {
  const calls = [], patches = [];
  const app = await start('index', { ui_lang }, {
    lexicon_list: () => [],
    check_in_calendar: ({ month }) => calendar(undefined, month, patches),
    make_up_check_in: args => {
      calls.push(structuredClone(args));
      patches.push(args.date);
      return calendar(undefined, null, patches);
    },
    ...handlers,
  }, undefined, undefined, browser);
  const { id } = app;
  await id('btn-book').click();
  await id('lex-check-in').click();
  assert.equal(id('view-check-in').hidden, false);
  assert.equal(id('view-lexicon').hidden, true);
  return { ...app, calls, day: n => id('check-in-days').children[n - 1] };
}

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test('check-in calendar · ' + (lang || 'default English') + ' · leap day entry, make-up and month navigation', async () => {
    const { id, day, calls, document, keydown } = await open(lang);
    assert.equal(id('lex-check-in').textContent, messages.checkInTitle[i]);
    assert.equal(id('check-in-days').children.length, 29);
    assert.equal(day(29).getAttribute('aria-current'), 'date');
    assert.equal(id('check-in-met').textContent, '1');
    assert.equal(id('check-in-missed').textContent, '27');
    assert.equal(id('check-in-current').textContent, '0');
    assert.ok(day(27).classList.contains('met'));
    assert.equal(id('check-in-apply').hidden, true);
    day(28).click();
    assert.equal(calls.length, 0);
    assert.ok(id('check-in-detail').textContent.includes(messages.checkInMissed[i]));
    assert.equal(id('check-in-apply').hidden, false);
    await id('check-in-apply').click();
    assert.deepEqual(calls, [{ date: '2024-02-28', today: '2024-02-29' }]);
    assert.ok(day(28).classList.contains('makeup'));
    assert.equal(id('check-in-current').textContent, '2');
    assert.equal(id('check-in-best').textContent, '2');
    assert.equal(id('check-in-made-up').textContent, '1');
    assert.equal(id('check-in-missed').textContent, '26');
    assert.ok(id('check-in-quota').textContent.includes('1/2'));
    assert.equal(id('check-in-apply').hidden, true);
    await id('check-in-prev').click();
    assert.equal(id('check-in-days').children.length, 31);
    day(30).click();
    assert.equal(id('check-in-apply').hidden, true);
    assert.equal(id('check-in-quota').textContent, messages.checkInClosed[i]);
    await id('check-in-next').click();
    assert.equal(id('check-in-next').disabled, true);
    assert.ok(day(28).classList.contains('makeup'));
    keydown('Escape');
    await flush();
    assert.equal(document.activeElement, id('lex-check-in'));
  });
}

test('check-in calendar reloads after sleeping across UTC month end before using a stale credit', async () => {
  let now = Date.parse('2024-02-29T23:59:59Z'), writes = 0;
  class Clock extends Date { static now() { return now; } }
  const { id, day } = await open(undefined, {
    check_in_calendar: ({ month }) => calendar(new Date(now).toISOString().slice(0, 10), month),
    make_up_check_in: () => { writes++; throw 'checkInChanged'; },
  }, { Date: Clock });
  day(28).click();
  assert.equal(id('check-in-apply').hidden, false);
  now += 1000;
  await id('check-in-apply').click();
  assert.equal(writes, 0);
  assert.equal(id('check-in-days').children.length, 31);
  assert.equal(day(1).getAttribute('aria-current'), 'date');
  assert.equal(day(2).disabled, true);
  assert.equal(id('check-in-apply').hidden, true);
  assert.ok(id('check-in-quota').textContent.includes('2/2'));
});

test('check-in calendar refresh follows the current month when midnight precedes a delayed timer', async () => {
  let now = Date.parse('2024-12-31T23:59:59Z');
  class Clock extends Date { static now() { return now; } }
  const { id, day } = await open(undefined, {
    check_in_calendar: ({ month }) => calendar(new Date(now).toISOString().slice(0, 10), month),
  }, { Date: Clock });
  assert.equal(day(31).getAttribute('aria-current'), 'date');
  now += 1000;
  await id('check-in-refresh').click();
  assert.equal(day(1).getAttribute('aria-current'), 'date', 'Refresh should follow the UTC year change');
  assert.equal(id('check-in-next').disabled, true);
  await id('check-in-prev').click();
  await id('check-in-refresh').click();
  assert.equal(id('check-in-next').disabled, false, 'keep an explicitly selected historical month');
  assert.equal(id('check-in-apply').hidden, true);
});

test('check-in calendar respects exhausted credits and keyboard selection', async () => {
  const { id, day, document, calls } = await open(undefined, {
    check_in_calendar: () => calendar(undefined, null, ['2024-02-01', '2024-02-02']),
  });
  day(29).onkeydown({ key: 'ArrowUp', preventDefault() {} });
  assert.equal(document.activeElement, day(22));
  assert.ok(id('check-in-detail').textContent.includes('2024-02-22'));
  assert.equal(id('check-in-apply').hidden, true);
  await id('check-in-apply').click();
  assert.equal(calls.length, 0);
  day(22).onkeydown({ key: 'Home', preventDefault() {} });
  assert.equal(day(1).tabIndex, 0);
  assert.equal(id('check-in-made-up').textContent, '2');
});

test('check-in calendar blocks concurrent writes, allows save retry and locks stale results', async () => {
  let rejectFirst, attempts = 0;
  const { id, day, keydown, document } = await open(undefined, {
    make_up_check_in: () => {
      if (++attempts === 1) return new Promise((_, reject) => { rejectFirst = reject; });
      if (attempts === 2) throw 'checkInChanged';
      return calendar();
    },
  });
  day(28).click();
  const saving = id('check-in-apply').click();
  keydown('Escape');
  await id('check-in-apply').click();
  assert.equal(id('view-check-in').hidden, false);
  assert.equal(attempts, 1);
  rejectFirst('checkInSaveFailed');
  await saving;
  assert.equal(id('check-in-status').textContent, messages.checkInSaveFailed[0]);
  assert.equal(document.activeElement, id('check-in-apply'));
  await id('check-in-apply').click();
  assert.equal(id('check-in-status').textContent, messages.checkInChanged[0]);
  day(26).click();
  assert.equal(id('check-in-apply').hidden, true);
  await id('check-in-apply').click();
  assert.equal(attempts, 2);
  await id('check-in-refresh').click();
  day(28).click();
  await id('check-in-apply').click();
  assert.equal(id('check-in-status').textContent, messages.checkInUnconfirmed[0]);
  assert.equal(id('check-in-apply').hidden, true);
});

test('check-in calendar rejects impossible February data and discards late reads after returning', async () => {
  let finish, reads = 0;
  const bad = calendar();
  bad.days[28].date = '2024-02-30';
  const { id, document } = await open(undefined, {
    check_in_calendar: () => ++reads === 1 ? bad : new Promise(resolve => { finish = resolve; }),
  });
  assert.equal(id('check-in-status').textContent, messages.checkInLoadFailed[0]);
  assert.equal(id('check-in-data').hidden, true);
  const pending = id('check-in-refresh').click();
  await id('check-in-back').click();
  finish(calendar());
  await pending;
  assert.equal(id('view-lexicon').hidden, false);
  assert.equal(document.activeElement, id('lex-check-in'));
  assert.equal(id('check-in-days').children.length, 0);
});
