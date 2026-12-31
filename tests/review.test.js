const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');

const card = (word, good = 3) => ({
  word, gloss: 'meaning', definition: word + '\nexample', encounters: 3, added: 1,
  sightings: ['No match', 'First ' + word, 'Last ' + word].map(sentence => ({ sentence, app: 'Reader', ts: 1 })),
  preview: { again: 1, hard: 2, good, easy: 12 },
});
const stats = (today_reviewed = 0, due_count = 0, daily_goal = 15) =>
  ({ today_reviewed, due_count, current_streak: 2, daily_goal });
const round = (...words) => ({ cards: words.map((word, i) => card(word, 3 + i)), progress: stats() });
const app = (handlers = {}, ui_lang = 'en') => start('index', { ui_lang }, {
  echo_round: () => round('alpha'), ...handlers,
});
const grades = page => page.document.querySelectorAll('.rv-grade');
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { resolve, promise };
};

test('Echo hides the standalone answer in the prompt and reveals its original case', async () => {
  const batch = round('cat');
  batch.cards[0].sightings = [{ sentence: 'A caterpillar met a CAT.', app: 'Reader', ts: 1 }];
  const { id, keydown } = await app({ echo_round: () => batch });
  await id('lex-review').click();
  const blank = () => id('rv-prompt').querySelector('.blank');
  assert.equal(blank().textContent, '…');
  keydown(' ');
  assert.equal(blank().textContent, 'CAT');
});

const noon = Date.UTC(2026, 11, 30, 12) / 1000;
function plan(ready, later = [], done = 0) {
  const batch = round(...ready.slice(0, 30));
  batch.progress = stats(done, ready.length);
  return {
    as_of: noon, next_due: later.length ? noon + 60 : noon + 86400,
    ready_count: ready.length, round: batch,
    items: [...ready, ...later].map((word, i) => ({
      word, interval_days: i + 1, due: i < ready.length ? noon : noon + 60,
    })),
  };
}

for (const [i, locale] of ['en', 'zh-CN', 'zh-TW'].entries()) {
  test(locale + ' · today starts the displayed batch, grades once and refreshes progress on return', async () => {
    let reads = 0, quick = 0;
    const grades = [];
    const { id, document, keydown } = await app({
      echo_today: () => ++reads === 1 ? plan(['river'], ['lake']) : plan([], ['lake'], 1),
      echo_round: () => { quick++; return round('wrong'); },
      echo_review_grade: ({ word, grade }) => { grades.push([word, grade]); return stats(1); },
      lexicon_list: () => [],
    }, locale);
    assert.equal(id('queue-start').textContent, messages.queueStartAction[i]);
    await id('lex-today').click();
    assert.equal(id('rv-title').textContent, messages.queueTitle[i]);
    assert.equal(id('view-review').getAttribute('aria-label'), messages.queueTitle[i]);
    assert.equal(id('view-review').getAttribute('data-i18n-aria-label'), 'queueTitle');
    assert.equal(id('rv-title').dataset.i18n, 'queueTitle');
    assert.equal(id('queue-summary').textContent, messages.queueSummary[i].replace('{ready}', 1).replace('{later}', 1));
    assert.equal(id('queue-start').textContent, messages.queueStart[i].replace('{count}', 1));
    assert.equal(document.activeElement, id('queue-start'));
    const rows = id('queue-rows').children;
    assert.equal(rows.length, 2);
    assert.equal(rows[0].children[0].textContent, 'river');
    assert.equal(rows[0].children[1].textContent, messages.day[i]);
    assert.equal(rows[1].children[0].firstElementChild.textContent, messages.queueLater[i]);
    assert.equal(rows[1].children[2].textContent, '2026-12-30 12:01');
    keydown('3');
    assert.equal(grades.length, 0);
    id('queue-start').click();
    assert.equal(id('view-review').getAttribute('aria-label'), messages.echo[i]);
    assert.equal(id('view-review').getAttribute('data-i18n-aria-label'), 'echo');
    assert.equal(id('rv-title').dataset.i18n, 'echo');
    assert.equal(id('rv-today').hidden, true);
    assert.equal(id('queue-rows').children.length, 0);
    keydown(' ');
    assert.equal(id('rv-word').textContent, 'river');
    keydown('3');
    await flush();
    assert.deepEqual(grades, [['river', 'good']]);
    assert.equal(id('rv-done').hidden, false);
    assert.equal(reads, 1);
    await id('rv-queue').click();
    assert.equal(id('view-review').getAttribute('aria-label'), messages.queueTitle[i]);
    assert.equal(id('queue-start').hidden, true);
    assert.equal(document.activeElement, id('rv-refresh'));
    assert.match(id('rv-progress').textContent, /1\/15/);
    assert.equal(id('queue-rows').children.length, 1);
    assert.equal(quick, 0);
    await id('rv-quit').click();
    assert.equal(document.activeElement, id('lex-today'));
  });
}

test('today pages include the backlog and later words, while Continue takes a fresh risk-ranked batch', async () => {
  const words = Array.from({ length: 31 }, (_, i) => 'word' + i);
  let reads = 0;
  const graded = [];
  const { id, keydown } = await app({
    echo_today: () => plan(++reads === 1 ? words : ['word30'], ['<b>later</b>']),
    echo_review_grade: ({ word }) => { graded.push(word); return stats(graded.length, 31 - graded.length); },
  });
  await id('lex-today').click();
  assert.equal(id('queue-page').textContent, '1 / 2');
  assert.equal(id('queue-rows').children.length, 30);
  id('queue-next').click();
  assert.equal(id('queue-rows').children.length, 2);
  assert.equal(id('queue-rows').children[0].firstElementChild.textContent, 'word30');
  assert.equal(id('queue-rows').children[1].firstElementChild.textContent, 'Later<b>later</b>');
  assert.equal(id('queue-next').disabled, true);
  id('queue-prev').click();
  assert.equal(id('queue-prev').disabled, true);
  id('queue-start').click();
  for (let i = 0; i < 30; i++) {
    keydown(' ');
    keydown('4');
    await flush();
  }
  assert.deepEqual(graded, words.slice(0, 30));
  await id('rv-more').click();
  assert.equal(reads, 2);
  keydown(' ');
  assert.equal(id('rv-word').textContent, 'word30');
});

test('Continue returns to today’s queue when the remaining word is no longer due', async () => {
  let reads = 0;
  const { id, keydown, document } = await app({
    echo_today: () => ++reads === 1 ? plan(['river'], ['lake']) : plan([], [], 1),
    // A word became due during the round, then was rescheduled before Continue.
    echo_review_grade: () => stats(1, 1),
  });
  await id('lex-today').click();
  id('queue-start').click();
  id('rv-show').click();
  keydown('3');
  await flush();
  assert.equal(id('rv-more').hidden, false);
  await id('rv-more').click();
  assert.equal(reads, 2);
  assert.equal(id('rv-today').hidden, false);
  assert.equal(id('rv-card').hidden, true);
  assert.equal(id('queue-start').hidden, true);
  assert.equal(id('queue-empty').hidden, false);
  assert.match(id('rv-progress').textContent, /1\/15/);
  assert.equal(document.activeElement, id('rv-refresh'));
});

test('today reload handles failure, an empty day and an overdue reply after leaving', async () => {
  let reads = 0;
  const late = deferred();
  const { id, emit } = await app({
    echo_today: () => {
      if (++reads === 1) throw Error();
      return reads === 2 ? plan([]) : late.promise;
    },
  });
  await id('lex-today').click();
  assert.equal(id('rv-status').textContent, messages.reviewLoadFailed[0]);
  await id('rv-reload').click();
  assert.equal(id('queue-empty').textContent, 'Next review · 2026-12-31 12:00 UTC');
  assert.equal(id('queue-scroll').hidden, true);
  assert.equal(id('queue-start').hidden, true);
  const request = id('rv-refresh').click();
  await emit('open-review');
  late.resolve(plan(['wrong']));
  await request;
  assert.equal(id('rv-today').hidden, true);
  assert.equal(id('rv-queue').hidden, true);
  id('rv-show').click();
  assert.equal(id('rv-word').textContent, 'alpha');
});

test('a stale grade reloads today’s queue without resubmitting or falling back to Echo', async () => {
  let reads = 0, writes = 0;
  const { id, keydown } = await app({
    echo_today: () => ++reads === 1 ? plan(['river']) : plan([], ['lake']),
    echo_review_grade: () => { writes++; throw 'reviewChanged'; },
  });
  await id('lex-today').click();
  id('queue-start').click();
  id('rv-show').click();
  keydown('3');
  await flush();
  assert.equal(id('rv-status').textContent, messages.reviewChanged[0]);
  keydown('3');
  await id('rv-reload').click();
  assert.equal(writes, 1);
  assert.equal(reads, 2);
  assert.equal(id('rv-today').hidden, false);
  assert.equal(id('rv-card').hidden, true);
  assert.equal(id('queue-start').hidden, true);
  assert.equal(id('queue-rows').children[0].firstElementChild.textContent, 'Laterlake');
});

test('today keeps keyboard focus on a visible control when a refresh removes a page or the last card', async () => {
  const words = Array.from({ length: 31 }, (_, i) => 'word' + i);
  const updates = [
    plan(words, ['later']), plan(['later'], ['last']), plan([], ['waiting']),
    plan([], ['next']), plan([]),
  ];
  let refresh;
  const { id, document } = await start('index', {}, {
    echo_today: () => updates.shift(),
  }, undefined, undefined, {
    setTimeout: (fn, ms) => { if (ms === 60000) refresh = fn; return ms; },
  });
  await id('lex-today').click();
  id('queue-next').focus();
  id('queue-next').click();
  assert.equal(document.activeElement, id('queue-prev'));
  await refresh();
  assert.equal(id('queue-pages').hidden, true);
  assert.equal(id('queue-rows').children[0].firstElementChild.textContent, 'later');
  assert.equal(document.activeElement, id('queue-start'));
  await refresh();
  assert.equal(id('queue-start').hidden, true);
  assert.equal(document.activeElement, id('rv-refresh'));
  id('rv-quit').focus();
  await refresh();
  assert.equal(document.activeElement, id('rv-quit'));
  id('queue-scroll').focus();
  await refresh();
  assert.equal(id('queue-scroll').hidden, true);
  assert.equal(document.activeElement, id('rv-refresh'));
});

test('timed queue updates keep the reading position and a failed refresh does not steal focus', async () => {
  const words = Array.from({ length: 31 }, (_, i) => 'word' + i);
  let refresh, reads = 0;
  const { id, document } = await start('index', {}, {
    echo_today: () => {
      if (++reads === 1) return plan(words, ['river', 'lake']);
      if (reads === 3) throw Error('offline');
      return plan([...words, 'river'], ['lake']);
    },
  }, undefined, undefined, {
    setTimeout: (fn, ms) => { if (ms === 60000) refresh = fn; return ms; },
  });
  await id('lex-today').click();
  const list = id('queue-scroll');
  list.focus();
  list.scrollTop = 120;
  await refresh();
  assert.equal(document.activeElement, list);
  assert.equal(list.scrollTop, 120);
  id('queue-next').click();
  assert.equal(list.scrollTop, 0);
  assert.equal(id('queue-rows').children[1].firstElementChild.textContent, 'river');
  id('rv-quit').focus();
  await refresh();
  assert.equal(document.activeElement, id('rv-quit'));
  assert.equal(id('rv-status').textContent, messages.reviewLoadFailed[0]);
  assert.equal(id('rv-reload').hidden, false);
  await id('rv-reload').click();
  assert.equal(id('rv-status').hidden, true);
  assert.equal(document.activeElement, id('queue-start'));
});

test('today wakes at due time and UTC midnight without replacing a round in flight', async () => {
  const timers = new Map();
  const late = deferred();
  let reads = 0;
  const { id } = await start('index', {}, {
    echo_today: () => {
      if (++reads === 1) return plan([], ['river']);
      if (reads === 2) return { ...plan(['river']), as_of: noon + 60 };
      return late.promise;
    },
  }, undefined, undefined, {
    setTimeout: (fn, ms) => { timers.set(ms, fn); return ms; },
    clearTimeout: ms => timers.delete(ms),
  });
  await id('lex-today').click();
  assert.equal(id('queue-start').hidden, true);
  await timers.get(60000)();
  assert.equal(id('queue-start').hidden, false);
  const midnight = (43200 - 60) * 1000;
  const request = timers.get(midnight)();
  id('queue-start').click();
  assert.equal(timers.has(midnight), false);
  late.resolve(plan(['wrong']));
  await request;
  assert.equal(id('rv-today').hidden, true);
  id('rv-show').click();
  assert.equal(id('rv-word').textContent, 'river');
});

for (const [i, locale] of ['en', 'zh-CN', 'zh-TW'].entries()) {
  test(locale + ' · one snapshot, four intervals, practice missed words once without grading twice', async () => {
    let opens = 0, legacy = 0;
    const submitted = [];
    const countLegacy = () => { legacy++; };
    const page = await app({
      echo_round: () => ++opens === 1 ? round('alpha', 'beta', 'gamma') : round('delta'),
      lexicon_due: countLegacy, echo_stats: countLegacy, echo_preview: countLegacy, lexicon_review: countLegacy,
      echo_review_grade: ({ word, grade }) => {
        submitted.push([word, grade]);
        return stats(submitted.length, 4 - submitted.length);
      },
    }, locale);
    const { emit, id, keydown, document } = page;
    await emit('open-review');
    for (const [j, key] of ['1', '4', '1'].entries()) {
      assert.equal(id('rv-progress').textContent, (j + 1) + ' / 3');
      keydown(' ');
      assert.deepEqual(grades(page).map(b => b.querySelector('small').textContent),
        [messages.day[i], ...[2, 3 + j, 12].map(d => messages.days[i].replace('{count}', d))]);
      keydown(key);
      await flush();
    }
    assert.deepEqual(submitted, [['alpha', 'again'], ['beta', 'easy'], ['gamma', 'again']]);
    assert.equal(id('rv-practice').textContent, messages.practiceMissed[i].replace('{count}', 2));
    assert.equal(id('rv-more').textContent, messages.reviewMore[i].replace('{count}', 1));
    assert.equal(id('rv-options').hidden, false);
    id('rv-practice').click();
    assert.equal(id('rv-options').hidden, true);
    assert.equal(id('rv-practice-note').hidden, false);
    for (const [j, word] of ['alpha', 'gamma'].entries()) {
      assert.equal(document.activeElement, id('rv-show'));
      keydown(' ');
      assert.equal(id('rv-word').textContent, word);
      assert.equal(id('rv-grades').hidden, true);
      assert.equal(document.activeElement, id('rv-advance'));
      assert.equal(id('rv-advance').textContent, messages[j ? 'practiceFinish' : 'practiceNext'][i]);
      keydown('3');
      keydown('Enter');
    }
    assert.equal(document.activeElement, id('rv-done'));
    assert.equal(id('rv-done').children[1].textContent, messages.practiceDone[i]);
    assert.equal(id('rv-practice').hidden, true);
    assert.equal(id('rv-more').hidden, false);
    assert.equal(submitted.length, 3);
    assert.equal(legacy, 0);
    assert.equal(opens, 1);
    await id('rv-more').click();
    assert.equal(opens, 2);
    keydown(' ');
    assert.equal(id('rv-word').textContent, 'delta');
    assert.equal(id('rv-grades').hidden, false);
  });
}

test('context navigation keeps the blank private until reveal and works across question types', async () => {
  const { id, keydown, emit } = await app();
  await emit('open-review');
  const blank = () => id('rv-prompt').querySelector('.blank');
  assert.equal(id('rv-pos').textContent, '2/2');
  assert.equal(blank().textContent, '…');
  keydown('ArrowRight');
  assert.equal(id('rv-pos').textContent, '1/2');
  id('rv-mode').click();
  assert.equal(id('rv-nav').hidden, true);
  assert.equal(id('rv-prompt').firstElementChild.textContent, 'meaning');
  id('rv-show').click();
  id('rv-mode').click();
  assert.equal(blank().textContent, 'alpha');
  keydown('ArrowLeft');
  assert.equal(blank().classList.contains('filled'), true);
  assert.equal(id('rv-pos').textContent, '2/2');
});

test('a failed save neither advances nor submits a binary fallback, and retry counts once', async () => {
  let tries = 0, fallback = 0;
  const { id, emit, keydown, document } = await app({
    echo_review_grade: () => { if (++tries === 1) throw 'reviewSaveFailed'; return stats(1); },
    lexicon_review: () => { fallback++; },
  });
  await emit('open-review');
  keydown(' ');
  keydown('1');
  await flush();
  assert.equal(fallback, 0);
  assert.equal(id('rv-status').textContent, messages.reviewSaveFailed[0]);
  assert.equal(id('rv-answer').hidden, false);
  assert.equal(document.activeElement, id('rv-answer'));
  keydown('3');
  await flush();
  assert.equal(tries, 2);
  assert.equal(id('rv-status').hidden, true);
  assert.equal(id('rv-options').hidden, true);
  assert.equal(id('rv-done').hidden, false);
  assert.equal(id('rv-done').firstElementChild.textContent, '100%');
});

test('load failure and stale card both offer reload, empty reload has no actions', async () => {
  let requests = 0, writes = 0;
  const { id, emit, keydown, document } = await app({
    echo_round: () => { if (++requests === 1) throw Error(); return requests === 2 ? round('alpha') : round(); },
    echo_review_grade: () => { writes++; throw 'reviewChanged'; },
  });
  await emit('open-review');
  assert.equal(id('rv-status').textContent, messages.reviewLoadFailed[0]);
  assert.equal(document.activeElement, id('rv-reload'));
  await id('rv-reload').click();
  keydown(' ');
  keydown('2');
  await flush();
  keydown('2');
  assert.equal(writes, 1);
  assert.equal(id('rv-status').textContent, messages.reviewChanged[0]);
  await id('rv-reload').click();
  assert.equal(id('rv-options').hidden, true);
  assert.equal(id('rv-done').children[1].textContent, messages.nothingDue[0]);
  assert.equal(id('rv-card').hidden, true);
  assert.equal(id('rv-status').hidden, true);
});

test('late round replies do not reopen a dismissed view or replace newer cards', async () => {
  const a = deferred(), b = deferred();
  const reads = [a.promise, b.promise, round('gamma')];
  const { id, emit, keydown } = await app({ echo_round: () => reads.shift() });
  const first = emit('open-review');
  keydown('Escape');
  a.resolve(round('alpha'));
  await first;
  assert.equal(id('view-review').hidden, true);
  const second = emit('open-review');
  await emit('open-review');
  b.resolve(round('beta'));
  await second;
  keydown(' ');
  assert.equal(id('rv-word').textContent, 'gamma');
});

test('a pending rating suppresses repeats and goal changes and cannot advance a new session', async () => {
  const response = deferred();
  let grades = 0, goals = 0, opens = 0;
  const { id, keydown, emit } = await app({
    echo_round: () => round(++opens === 1 ? 'alpha' : 'beta'),
    echo_review_grade: () => { grades++; return response.promise; },
    echo_set_goal: () => { goals++; },
  });
  await emit('open-review');
  keydown(' ');
  keydown('1', { repeat: true });
  assert.equal(grades, 0);
  keydown('1');
  keydown('4');
  id('rv-stats').click();
  assert.equal(grades, 1);
  assert.equal(goals, 0);
  await emit('open-review');
  response.resolve(stats(9));
  await flush();
  keydown(' ');
  assert.equal(id('rv-word').textContent, 'beta');
  assert.equal(id('rv-stats').textContent, 'Today 0/15 · 2-day streak');
});

test('daily goal retry preserves the current card and refreshes the completed summary', async () => {
  let calls = 0;
  const { id, emit, keydown } = await app({
    echo_set_goal: ({ goal }) => { if (++calls === 1) throw Error(); return stats(1, 0, goal); },
    echo_review_grade: () => stats(1),
  });
  await emit('open-review');
  await id('rv-stats').click();
  assert.equal(id('rv-status').textContent, messages.reviewGoalFailed[0]);
  keydown(' ');
  keydown('4');
  await flush();
  await id('rv-stats').click();
  assert.equal(id('rv-done').hidden, false);
  assert.match(id('rv-done').lastElementChild.textContent, /1\/20/);
});
