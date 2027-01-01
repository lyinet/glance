const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

// Run in this test file's own Node process. March 8 has only 23 hours here.
process.env.TZ = 'America/Denver';
const today = Date.UTC(2026, 2, 9, 6) / 1000;
const yesterday = Date.UTC(2026, 2, 8, 7) / 1000;
const tomorrow = today + 86400;
const progress = (n = 0) => ({ today_reviewed: n, daily_goal: 15, current_streak: 1, due_count: 99 });
const card = word => ({
  word, definition: '', gloss: 'meaning', added: 1, encounters: 1, sightings: [],
  preview: { again: 1, hard: 2, good: 3, easy: 4 },
});
function plan(rows, as_of = today + 600) {
  const ready = rows.filter(([, due]) => due <= as_of);
  return {
    as_of, ready_count: ready.length, next_due: rows.find(([, due]) => due > as_of)?.[1] ?? null,
    items: rows.map(([word, due]) => ({ word, due, interval_days: 1 })),
    round: { cards: ready.slice(0, 30).map(([word]) => card(word)), progress: progress() },
  };
}

async function open(rows, { ui_lang, now = today + 600, ...handlers } = {}) {
  const reads = [], requests = [], grades = [], timers = new Map();
  const clock = { now };
  function read(tag = null) {
    reads.push(tag);
    return plan(rows.filter(([, , label]) => tag === null || tag === label), clock.now);
  }
  const page = await start('index', { ui_lang }, {
    lexicon_list: () => [],
    echo_today: () => read(),
    echo_tag: ({ tag }) => read(tag),
    echo_overdue_round(args) {
      requests.push(structuredClone(args));
      return { cards: args.items.map(([word]) => card(word)), progress: progress(grades.length) };
    },
    echo_review_grade(args) {
      const row = rows.find(([word]) => word === args.word);
      if (!row || row[1] !== args.overdue.due) throw 'reviewChanged';
      grades.push(structuredClone(args));
      row[1] = clock.now + 86400;
      return progress(grades.length);
    },
    echo_stats: () => progress(grades.length),
    ...handlers,
  }, undefined, undefined, {
    Date: class extends Date { static now() { return clock.now * 1000; } },
    setTimeout(fn, ms) { timers.set(ms, fn); return ms; },
    clearTimeout(ms) { timers.delete(ms); },
  });
  const { id, document } = page;
  await id('lex-today').click();
  const rate = grade => document.querySelectorAll('.rv-grade').find(b => b.dataset.grade === grade).click();
  return { ...page, button: id('queue-overdue'), rate, clock, reads, requests, grades, timers };
}

for (const [i, ui_lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test((ui_lang || 'default English') + ' · local midnight cutoff, empty hint and disabled direct activation', async () => {
    const rows = [['midnight', today], ['earlier', today + 5], ['next', tomorrow]];
    const { id, button, reads, requests, locale } = await open(rows, { ui_lang });
    assert.equal(locale(), ui_lang || 'en');
    assert.equal(button.textContent, messages.overdueReviewAction[i] + ' · 0');
    assert.equal(button.disabled, true);
    assert.equal(button.getAttribute('aria-describedby'), 'queue-overdue-note');
    assert.equal(id('queue-overdue-note').textContent, messages.overdueReviewEmpty[i]);
    assert.equal(id('queue-start').hidden, false);
    await button.onclick();
    assert.deepEqual([reads.length, requests.length], [1, 0]);
    rows.unshift(['last second', today - 1]);
    await id('rv-refresh').click();
    assert.equal(button.disabled, false);
    assert.equal(button.textContent, messages.overdueReviewAction[i] + ' · 1');
    assert.equal(id('queue-overdue-note').textContent, messages.overdueReviewOrder[i]);
    await button.click();
    assert.equal(id('rv-title').textContent, messages.overdueReviewTitle[i]);
    assert.equal(id('view-review').getAttribute('aria-label'), messages.overdueReviewTitle[i]);
    assert.deepEqual(requests, [{ items: [['last second', today - 1]], before: today, tag: null }]);
  });
}

test('oldest local day first across pages, stable within the 23-hour day, then scoped Continue', async () => {
  const first = ['late', today - 1], second = ['early', yesterday];
  const oldest = ['oldest', yesterday - 1];
  const rows = [['already due today', today], first, second,
    ...Array.from({ length: 28 }, (_, i) => ['word' + i, yesterday + i]), oldest];
  const expected = structuredClone([oldest, first, second, ...rows.slice(3, -1)]);
  const { id, button, rate, requests, grades } = await open(rows);
  assert.match(button.textContent, / · 31$/);
  await button.click();
  assert.deepEqual(requests[0].items, expected.slice(0, 30));
  for (const [word, due] of expected.slice(0, 30)) {
    id('rv-show').click();
    assert.equal(id('rv-word').textContent, word);
    await rate('good');
    assert.deepEqual(grades.at(-1), { word, grade: 'good', overdue: { due, before: today, tag: null } });
  }
  await flush();
  assert.equal(id('rv-receipt-questions').textContent, '30');
  assert.equal(id('rv-more').textContent, messages.reviewMore[0].replace('{count}', 1));
  await id('rv-more').click();
  assert.deepEqual(requests[1].items, expected.slice(30));
  id('rv-show').click();
  await rate('again');
  await flush();
  assert.equal(id('rv-more').hidden, true);
  assert.equal(id('rv-practice').hidden, true);
  assert.equal(new Set(grades.map(g => g.word)).size, 31);
  await id('rv-queue').click();
  assert.equal(button.disabled, true);
  assert.equal(id('queue-start').hidden, false);
});

test('a tag queue filters the count, batch, grade and continuation without falling back to the whole book', async () => {
  const activity = { added: 0, reviewed: 0 };
  const rows = [['road', yesterday - 1, 'travel'], ['river', yesterday, 'water'], ['lake', today, 'water']];
  const { id, button, reads, requests, rate, grades } = await open(rows, {
    vocabulary_stats: () => ({
      total: 3, due: 3, learning: 3, archived: 0, mastered: 0,
      today: activity, last_7: activity, last_30: activity,
      tags: { water: { active: 2, due: 2, archived: 0, mastered: 0 } },
    }),
  });
  await id('lex-stats-open').click();
  await id('stats-tag-list').children[0].querySelector('.tag-review-start').click();
  await id('rv-queue').click();
  assert.match(button.textContent, / · 1$/);
  await button.click();
  assert.equal(id('rv-tag').textContent, '#water');
  assert.deepEqual(requests, [{ items: [['river', yesterday]], before: today, tag: 'water' }]);
  id('rv-show').click();
  await rate('hard');
  await flush();
  assert.equal(grades[0].overdue.tag, 'water');
  assert.equal(id('rv-more').hidden, true);
  assert.deepEqual(reads, [null, 'water', 'water', 'water', 'water']);
});

test('local midnight wakes the queue before UTC midnight and a stale refresh cannot replace the latest read', async () => {
  const late = Promise.withResolvers();
  let n = 0;
  const rows = [['past', yesterday], ['just due', today - 1]];
  const { button, clock, timers, requests } = await open(rows, {
    now: today - 1,
    echo_today() {
      if (++n === 1) return plan(rows, today - 1);
      if (n === 2) return late.promise;
      return plan(rows.slice(1), today);
    },
  });
  assert.equal(button.disabled, true);
  const refresh = timers.get(1000);
  clock.now = today;
  const pending = refresh();
  await refresh();
  late.resolve(plan(rows, today - 1));
  await pending;
  assert.match(button.textContent, / · 1$/);
  await button.click();
  assert.deepEqual(requests[0].items, [rows[1]]);
});

test('refresh on entry never falls through to ordinary cards when the last overdue word changed', async () => {
  const rows = [['old', yesterday], ['today', today]];
  const { id, button, requests } = await open(rows);
  rows.shift();
  await button.click();
  assert.equal(id('rv-today').hidden, false);
  assert.equal(id('rv-card').hidden, true);
  assert.equal(button.disabled, true);
  assert.equal(requests.length, 0);
});

test('a batch that arrives after exit cannot replace a newer queue or restore a disabled action', async () => {
  const late = Promise.withResolvers();
  const rows = [['first', yesterday]];
  const { id, button, grades } = await open(rows, { echo_overdue_round: () => late.promise });
  const loading = button.click();
  await flush();
  await id('rv-quit').click();
  rows[0][1] = today;
  await id('lex-today').click();
  late.resolve({ cards: [card('first')], progress: progress(99) });
  await loading;
  assert.equal(id('rv-today').hidden, false);
  assert.equal(button.disabled, true);
  assert.equal(id('rv-card').hidden, true);
  assert.equal(id('rv-goal-meter').value, 0);
  assert.equal(grades.length, 0);
});

test('a mismatched card response cannot be graded and reload checks the same scope', async () => {
  const rows = [['only', yesterday]];
  let loads = 0;
  const { id, button, grades, rate } = await open(rows, {
    echo_overdue_round: () => ({ cards: [card(++loads === 1 ? 'wrong' : 'only')], progress: progress() }),
  });
  await button.click();
  assert.equal(id('rv-status').textContent, messages.reviewChanged[0]);
  assert.equal(id('rv-card').hidden, true);
  await rate('good');
  assert.equal(grades.length, 0);
  await id('rv-reload').click();
  id('rv-show').click();
  assert.equal(id('rv-word').textContent, 'only');
  assert.equal(loads, 2);
});

test('a finished batch wakes at local midnight without replaying a grade or changing its receipt', async () => {
  const rows = [['old', yesterday - 1], ['new', yesterday]];
  const { id, button, clock, timers, grades, rate, requests } = await open(rows, { now: today - 1 });
  await button.click();
  id('rv-show').click();
  await rate('easy');
  await flush();
  assert.equal(id('rv-more').hidden, true);
  clock.now = today;
  await timers.get(1000)();
  assert.equal(id('rv-more').hidden, false);
  assert.equal(id('rv-receipt-questions').textContent, '1');
  assert.equal(grades.length, 1);
  await id('rv-more').click();
  assert.deepEqual(requests[1].items, [['new', yesterday]]);
});

test('midnight during batch loading discards the previous day and rechecks the entire queue', async () => {
  const rows = [['old', yesterday - 1], ['new', yesterday]];
  const pending = Promise.withResolvers();
  const batches = [];
  const { id, clock, button } = await open(rows, {
    now: today - 1,
    echo_overdue_round({ items }) {
      batches.push(structuredClone(items));
      return batches.length === 1 ? pending.promise : { cards: items.map(([word]) => card(word)), progress: progress(1) };
    },
  });
  const loading = button.click();
  await flush();
  clock.now = today;
  rows.shift();
  pending.resolve({ cards: [card('old')], progress: progress(0) });
  await loading;
  id('rv-show').click();
  assert.deepEqual(batches, [[['old', yesterday - 1]], [['new', yesterday]]]);
  assert.equal(id('rv-word').textContent, 'new');
  assert.equal(id('rv-goal-meter').value, 1);
});

test('a rescheduled but still due card is rejected once, reload uses the new snapshot and counts only its grade', async () => {
  const rows = [['river', yesterday]];
  const { id, button, rate, grades, requests } = await open(rows);
  await button.click();
  rows[0][1] = yesterday + 1;
  id('rv-show').click();
  await rate('easy');
  await rate('easy');
  assert.equal(id('rv-status').textContent, messages.reviewChanged[0]);
  assert.equal(id('rv-receipt').hidden, true);
  assert.equal(grades.length, 0);
  await id('rv-reload').click();
  assert.equal(requests[1].items[0][1], yesterday + 1);
  id('rv-show').click();
  const saving = rate('good');
  await rate('good');
  await saving;
  await flush();
  assert.equal(grades.length, 1);
  assert.equal(id('rv-receipt-questions').textContent, '1');
  assert.equal(id('rv-more').hidden, true);
});

test('quitting during a grade waits for the write and reopens with only ungraded words', async () => {
  const pending = Promise.withResolvers();
  const rows = [['first', yesterday - 1], ['second', yesterday]];
  const saved = [];
  const { id, button, rate, requests } = await open(rows, {
    async echo_review_grade({ word }) {
      await pending.promise;
      saved.push(word);
      rows.shift();
      return progress(1);
    },
  });
  await button.click();
  id('rv-show').click();
  const write = rate('good');
  id('rv-quit').click();
  assert.equal(id('view-review').hidden, false);
  pending.resolve();
  await write;
  await id('lex-today').click();
  await button.click();
  assert.deepEqual(requests[1].items, [['second', yesterday]]);
  assert.deepEqual(saved, ['first']);
});

test('late config preserves the revealed card and a midnight grade refreshes the remaining scope exactly once', async () => {
  const config = Promise.withResolvers(), pending = Promise.withResolvers();
  const rows = [['past', yesterday - 1], ['new', yesterday]];
  let writes = 0;
  const { id, clock, button, rate, requests } = await open(rows, {
    now: today - 1, get_config: () => config.promise,
    async echo_review_grade() {
      writes++;
      await pending.promise;
      rows.shift();
      return progress(1);
    },
  });
  await button.click();
  id('rv-show').click();
  const write = rate('good');
  config.resolve({ ui_lang: 'zh-TW' });
  await flush();
  assert.equal(id('rv-title').textContent, messages.overdueReviewTitle[2]);
  assert.equal(id('rv-word').textContent, 'past');
  assert.equal(id('rv-answer').hidden, false);
  clock.now = today;
  pending.resolve();
  await write;
  await flush();
  assert.equal(writes, 1);
  assert.equal(id('rv-more').textContent, messages.reviewMore[2].replace('{count}', 1));
  await id('rv-more').click();
  assert.deepEqual(requests[1].items, [['new', yesterday]]);
});

test('End invalidates a pending batch immediately even if midnight falls during the return to Wordbook', async () => {
  const batch = Promise.withResolvers(), book = Promise.withResolvers();
  let batches = 0;
  const { id, button, clock, document } = await open([['old', yesterday - 1]], {
    now: today - 1,
    echo_overdue_round() { batches++; return batch.promise; },
    lexicon_list: () => book.promise,
  });
  const loading = button.click();
  await flush();
  const leaving = id('rv-quit').click();
  clock.now = today;
  batch.resolve({ cards: [card('old')], progress: progress(99) });
  await loading;
  const hiddenWhileLeaving = id('rv-card').hidden;
  book.resolve([]);
  await leaving;
  assert.equal(batches, 1);
  assert.equal(hiddenWhileLeaving, true);
  assert.equal(id('view-lexicon').hidden, false);
  assert.equal(document.activeElement, id('lex-today'));
});

for (const action of ['End', 'Wordbook shortcut']) {
  test(action + ' during grading waits for the save and blocks another rating while Wordbook loads', async () => {
    const saving = Promise.withResolvers(), book = Promise.withResolvers();
    let writes = 0, reads = 0;
    const { id, button, rate, keydown } = await open([['old', yesterday]], {
      echo_review_grade() { writes++; return saving.promise; },
      lexicon_list() { reads++; return book.promise; },
    });
    await button.click();
    id('rv-show').click();
    const saved = rate('good');
    if (action === 'End') id('rv-quit').click();
    else keydown('2', { metaKey: true });
    const beforeSave = reads;
    saving.resolve(progress(1));
    await flush();
    keydown('3');
    await flush();
    book.resolve([]);
    await saved;
    await flush();
    assert.equal(beforeSave, 0);
    assert.equal(writes, 1);
    assert.equal(reads, 1);
    assert.equal(id('view-lexicon').hidden, false);
  });
}

test('a failed return offers a localized retry without reactivating the saved card', async () => {
  const saving = Promise.withResolvers();
  let reads = 0, writes = 0;
  const { id, button, rate } = await open([['old', yesterday]], {
    ui_lang: 'zh-TW',
    echo_review_grade() { writes++; return saving.promise; },
    lexicon_list() { if (++reads === 1) throw Error('synthetic read failure'); return []; },
  });
  await button.click();
  id('rv-show').click();
  const saved = rate('hard');
  id('rv-quit').click();
  saving.resolve(progress(1));
  await saved;
  assert.equal(id('rv-card').hidden, true);
  assert.equal(id('rv-status').textContent, messages.overdueReturnFailed[2]);
  assert.equal(id('rv-reload').hidden, false);
  await rate('hard');
  await id('rv-quit').click();
  assert.equal(id('view-lexicon').hidden, false);
  assert.equal(writes, 1);
  assert.equal(reads, 2);
});
