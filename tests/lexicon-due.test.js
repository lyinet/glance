// Synthetic entries and a controlled local clock. No app data or network.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./ui-harness.js');
const { lexiconDueMatches } = require('../ui/lib/helpers.js');
const messages = require('../ui/lib/messages.js');

process.env.TZ = 'America/Denver';
const leapDay = Date.UTC(2024, 1, 29, 7) / 1000;
const march = Date.UTC(2024, 2, 1, 7) / 1000;
const monday = Date.UTC(2024, 2, 4, 7) / 1000;
const entry = (word, due, extra) => ({
  word, due, stage: 0, archived: false, tags: [], sightings: [], encounters: 1, last_seen: 1, ...extra,
});
const statuses = ['all', 'overdue', 'today', 'tomorrow', 'week'];
const labels = ['all', 'lexOverdue', 'lexDueToday', 'tomorrowTitle', 'lexDueWeek'];

test('leap day through March and Monday uses half-open local dates, independently of the selected count', () => {
  const entries = [
    entry('old', 0), entry('yesterday', leapDay - 1), entry('start', leapDay), entry('late', march - 1),
    entry('next', march), entry('last', march + 86399), entry('saturday', march + 86400),
    entry('sunday', monday - 1), entry('monday', monday), entry('archived', march, { archived: true }),
    entry('mastered', leapDay, { stage: 8 }), entry('missing'), entry('invalid', -1),
  ];
  const expected = {
    all: entries.map(e => e.word), overdue: ['old', 'yesterday'], today: ['start', 'late'],
    tomorrow: ['next', 'last'], week: ['start', 'late', 'next', 'last', 'saturday', 'sunday'],
  };
  for (const status of statuses) {
    const { matches, counts } = lexiconDueMatches(entries, status, (leapDay + 1) * 1000);
    assert.deepEqual(matches.map(e => e.word), expected[status]);
    assert.deepEqual(counts, { all: 13, overdue: 2, today: 2, tomorrow: 2, week: 6 });
  }
});

test('short and long Sundays stop at local Monday even when the hour changes', () => {
  for (const [start, end] of [
    [Date.UTC(2024, 2, 10, 7), Date.UTC(2024, 2, 11, 6)],
    [Date.UTC(2024, 10, 3, 6), Date.UTC(2024, 10, 4, 7)],
  ]) {
    const rows = [entry('first', start / 1000), entry('last', end / 1000 - 1), entry('monday', end / 1000)];
    const sunday = lexiconDueMatches(rows, 'week', start);
    assert.deepEqual(sunday.counts, { all: 3, overdue: 0, today: 2, tomorrow: 1, week: 2 });
    assert.deepEqual(sunday.matches, rows.slice(0, 2));
    assert.deepEqual(lexiconDueMatches(rows, 'tomorrow', start - 1).matches, sunday.matches);
    assert.deepEqual(lexiconDueMatches(rows, 'week', end).matches, [rows[2]]);
  }
});

test('a local new year east of UTC starts on the previous UTC date', t => {
  process.env.TZ = 'Asia/Kathmandu';
  t.after(() => { process.env.TZ = 'America/Denver'; });
  const start = Date.UTC(2023, 11, 31, 18, 15);
  const rows = [entry('before', start / 1000 - 1), entry('after', start / 1000)];
  assert.deepEqual(lexiconDueMatches(rows, 'tomorrow', start - 1).matches, [rows[1]]);
  assert.deepEqual(lexiconDueMatches(rows, 'today', start).matches, [rows[1]]);
});

async function open(entries, { ui_lang, now = leapDay + 60, ...handlers } = {}) {
  const timers = new Set();
  const clock = { now };
  const app = await start('index', { ui_lang }, {
    lexicon_list: () => structuredClone(entries), history_list: () => ({ revision: 0, entries: [] }), ...handlers,
  }, undefined, undefined, {
    Date: class extends Date { static now() { return clock.now * 1000; } },
    setTimeout(run, delay) { const timer = { run, delay }; timers.add(timer); return timer; },
    clearTimeout(timer) { timers.delete(timer); },
  });
  await app.emit('open-lexicon');
  const { id, document } = app;
  return {
    ...app, clock, timers,
    words: () => id('lex-list').children.map(card => card.dataset.word),
    filter: value => document.querySelectorAll('#lex-filters .fpill').find(b => b.dataset.filter === value).click(),
    choose: value => id('lex-due-' + value).click(),
    checkCounts(counts, selected = 'all', lang = 0) {
      for (const [i, status] of statuses.entries()) {
        const button = id('lex-due-' + status);
        assert.equal(button.textContent, messages.lexDueCount[lang]
          .replace('{label}', messages[labels[i]][lang]).replace('{count}', counts[i]));
        assert.equal(button.getAttribute('aria-pressed'), String(status === selected));
        assert.equal(button.classList.contains('on'), status === selected);
      }
    },
  };
}

test('English by default and both Chinese locales distinguish empty books and zero matches', async () => {
  for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
    const empty = await open([], { ui_lang: lang });
    assert.equal(empty.locale(), lang || 'en');
    empty.checkCounts([0, 0, 0, 0, 0], 'all', i);
    assert.equal(empty.id('lex-empty').hidden, false);
    assert.equal(empty.id('lex-stats').textContent, '');
    const { id, choose, checkCounts, words } = await open([entry('later', march)], { ui_lang: lang });
    assert.equal(id('lex-due-label').textContent, messages.lexDueDate[i]);
    assert.equal(id('lex-clear-filters').textContent, messages.lexClearFilters[i]);
    choose('overdue');
    checkCounts([1, 0, 0, 1, 1], 'overdue', i);
    assert.equal(id('lex-empty').hidden, true);
    assert.equal(id('lex-stats').textContent, messages.noMatches[i]);
    assert.ok(id('lex-copy').disabled && id('lex-select').disabled);
    id('lex-clear-filters').click();
    assert.deepEqual(words(), ['later']);
    assert.ok(id('lex-clear-filters').disabled);
  }
});

test('counts use search, tag and starred scope, date All removes only dates, clear keeps sort', async () => {
  const common = { tags: ['one'], starred: true };
  const { id, document, words, filter, choose, checkCounts } = await open([
    entry('sun-z', march - 1, common), entry('sun-a', leapDay, common), entry('sun-c', march, common),
    entry('sun-b', leapDay, { starred: true }), entry('sun-d', leapDay, { tags: ['one'] }),
    entry('moon', leapDay, common), entry('sun-e', leapDay, { ...common, archived: true }),
  ]);
  id('lex-search').value = 'SUN';
  id('lex-search').oninput();
  id('lex-tag').value = 'one';
  id('lex-tag').onchange();
  filter('starred');
  choose('today');
  id('lex-sort').value = 'alpha';
  id('lex-sort').onchange();
  checkCounts([4, 0, 2, 1, 3], 'today');
  assert.deepEqual(words(), ['sun-a', 'sun-z']);
  choose('all');
  assert.deepEqual(words(), ['sun-a', 'sun-c', 'sun-e', 'sun-z']);
  filter('due');
  // Due replaces Starred, so the unstarred sun-d is also due now.
  checkCounts([2, 0, 2, 0, 2]);
  assert.deepEqual(words(), ['sun-a', 'sun-d']);
  choose('tomorrow');
  assert.deepEqual(words(), []);
  id('lex-clear-filters').click();
  checkCounts([7, 0, 5, 1, 6]);
  assert.equal(document.activeElement, id('lex-search'));
  assert.equal(id('lex-search').value, '');
  assert.equal(id('lex-tag').value, '');
  assert.deepEqual(words(), ['moon', 'sun-a', 'sun-b', 'sun-c', 'sun-d', 'sun-e', 'sun-z']);
});

test('count before pagination and grouping, copy all matching pages and drop a stale batch selection', async () => {
  const data = Array.from({ length: 41 }, (_, n) => entry('sample' + n, leapDay, { tags: ['a', 'b'] }));
  let text;
  const { id, choose, checkCounts, words } = await open([...data, entry('outside', march)], {
    copy: args => { text = args.text; },
  });
  id('lex-next').click();
  choose('today');
  checkCounts([42, 0, 41, 1, 42], 'today');
  assert.equal(words().length, 40);
  await id('lex-copy').click();
  assert.match(text, /sample40/);
  assert.doesNotMatch(text, /outside/);
  id('lex-group').click();
  assert.equal(id('lex-list').querySelectorAll('.lex-item').length, 82);
  checkCounts([42, 0, 41, 1, 42], 'today');
  id('lex-select').click();
  id('lex-all').click();
  assert.equal(id('lex-copy-selected').disabled, false);
  choose('tomorrow');
  assert.equal(id('lex-copy-selected').disabled, true);
  assert.equal(id('lex-list').querySelectorAll('.lex-item').length, 1);
  choose('overdue');
  assert.equal(id('lex-stats').textContent, messages.noMatches[0]);
});

test('archive changes update counts and remove words from a date filter', async () => {
  let archived = false;
  const { id, choose, checkCounts, words } = await open([entry('example', leapDay)], {
    lexicon_toggle_archive: () => ({ archived: archived = !archived }),
  });
  const card = id('lex-list').firstElementChild;
  card.click();
  await card.querySelector('.e-arch').onclick();
  checkCounts([1, 0, 0, 0, 0]);
  await card.querySelector('.e-arch').onclick();
  checkCounts([1, 0, 1, 0, 1]);
  choose('today');
  const today = id('lex-list').firstElementChild;
  today.click();
  await today.querySelector('.e-arch').onclick();
  assert.deepEqual(words(), []);
  checkCounts([1, 0, 0, 0, 0], 'today');
});

test('an unarchive reply can add a match after switching from All to a date', async () => {
  let finish;
  const { id, choose, checkCounts, words } = await open([entry('hidden', march, { archived: true })], {
    lexicon_toggle_archive: () => new Promise(resolve => { finish = resolve; }),
  });
  const card = id('lex-list').firstElementChild;
  card.click();
  const request = card.querySelector('.e-arch').onclick();
  choose('tomorrow');
  assert.deepEqual(words(), []);
  finish({ archived: false });
  await request;
  checkCounts([1, 0, 0, 1, 1], 'tomorrow');
  assert.deepEqual(words(), ['hidden']);
});

test('midnight, focus and visibility refresh the selected day and cancel stale timers on history', async () => {
  for (const event of ['timer', 'focus', 'visibilitychange']) {
    const { id, document, window, timers, clock, choose, words, checkCounts } = await open([
      entry('feb', march - 1), entry('mar', march),
    ], { now: march - 1 });
    choose('today');
    assert.deepEqual(words(), ['feb']);
    const jobs = [...timers].filter(job => job.delay === 1000);
    assert.equal(jobs.length, 1);
    clock.now = march;
    if (event === 'timer') jobs[0].run();
    else (event === 'focus' ? window : document).dispatchEvent({ type: event });
    assert.deepEqual(words(), ['mar']);
    checkCounts([2, 1, 1, 0, 1], 'today');
    const next = [...timers].find(job => job.delay === 86400000);
    assert.ok(next);
    await id('tab-history').click();
    assert.ok(!timers.has(next));
    assert.equal(id('lex-bar').hidden, true);
    clock.now += 86400;
    next.run();
    await id('tab-words').click();
    checkCounts([2, 2, 0, 0, 0], 'today');
    assert.deepEqual(words(), []);
  }
});

test('midnight in All updates counts without closing the editor and exiting cancels the next timer', async () => {
  const { id, clock, timers, checkCounts } = await open([entry('sample', march)], { now: march - 1 });
  const card = id('lex-list').firstElementChild;
  card.click();
  checkCounts([1, 0, 0, 1, 1]);
  clock.now = march;
  [...timers].find(job => job.delay === 1000).run();
  checkCounts([1, 0, 1, 0, 1]);
  assert.equal(id('lex-list').firstElementChild, card);
  assert.ok(card.classList.contains('open'));
  const next = [...timers].find(job => job.delay === 86400000);
  assert.ok(next);
  id('btn-book').click();
  assert.ok(!timers.has(next));
});

test('Due can gain a match at midnight even if it hid every upcoming word', async () => {
  const { filter, choose, words, checkCounts, clock, timers } = await open([entry('new', march)], { now: march - 1 });
  filter('due');
  choose('today');
  assert.deepEqual(words(), []);
  clock.now = march;
  [...timers].find(job => job.delay === 1000).run();
  checkCounts([1, 0, 1, 0, 1], 'today');
  assert.deepEqual(words(), ['new']);
});

test('an early timer after a clock correction waits for the actual local midnight', async () => {
  const { choose, words, clock, timers } = await open([entry('new', march)], { now: march - 1 });
  choose('tomorrow');
  const early = [...timers].find(job => job.delay === 1000);
  clock.now = march - 10;
  early.run();
  assert.deepEqual(words(), ['new']);
  assert.ok(!timers.has(early));
  const retry = [...timers].filter(job => job.delay === 10000);
  assert.equal(retry.length, 1);
  clock.now = march;
  retry[0].run();
  assert.deepEqual(words(), []);
});

test('returning to an earlier local date refreshes an all-overdue book with no active timer', async t => {
  const { choose, words, checkCounts, window, timers, clock } = await open([
    entry('sample', march - 600),
  ], { now: march + 600 });
  choose('overdue');
  checkCounts([1, 1, 0, 0, 0], 'overdue');
  assert.deepEqual(words(), ['sample']);
  assert.ok(![...timers].some(job => job.delay === (24 * 60 - 10) * 60000));

  // 00:10 in Denver is still 23:10 on leap day in Los Angeles.
  process.env.TZ = 'America/Los_Angeles';
  t.after(() => { process.env.TZ = 'America/Denver'; });
  window.dispatchEvent({ type: 'focus' });
  checkCounts([1, 0, 1, 0, 1], 'overdue');
  assert.deepEqual(words(), []);
  const midnight = [...timers].find(job => job.delay === 50 * 60000);
  assert.ok(midnight);
  clock.now = march + 3600;
  midnight.run();
  checkCounts([1, 1, 0, 0, 0], 'overdue');
  assert.deepEqual(words(), ['sample']);
  assert.ok(!timers.has(midnight));
});
