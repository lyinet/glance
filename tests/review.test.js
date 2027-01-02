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

for (const [i, locale] of ['en', 'zh-CN', 'zh-TW'].entries()) {
  test(locale + ' · consecutive misses count, train one word and refresh to empty', async () => {
    const check = { misses: 3, reviews: 8, due: '12345', early: true };
    const batch = round('lake');
    batch.cards[0].repeat = check;
    let submitted;
    const page = await app({
      lexicon_list: () => [],
      repeat_book: () => submitted ? [] : [{ word: 'lake', miss_streak: 3, forgot_count: 6, last_forgot: noon }],
      repeat_round: () => batch,
      repeat_review_grade: args => { submitted = args; return stats(1); },
    }, locale);
    const { id, document } = page;
    assert.equal(id('lex-repeat').textContent, messages.repeatBook[i]);
    await id('lex-repeat').click();
    assert.equal(id('wrong-title').textContent, messages.repeatBook[i]);
    assert.equal(id('wrong-summary').textContent, messages.repeatBookSummary[i].replace('{count}', 1));
    assert.equal(id('wrong-rows').querySelector('.wrong-streak').textContent, messages.repeatMisses[i].replace('{count}', 3));
    assert.equal(id('wrong-dictation').hidden, true);
    await id('wrong-start').click();
    keydownReveal(document, id);
    assert.equal(grades(page)[2].querySelector('small').textContent, messages.repeatUnchanged[i]);
    await grades(page)[2].click();
    assert.equal(submitted.word, 'lake');
    assert.equal(submitted.grade, 'good');
    assert.deepEqual(submitted.check, check);
    assert.equal(id('rv-done').children[1].textContent, messages.repeatReviewDone[i]);
    await id('rv-quit').click();
    assert.equal(id('wrong-empty-text').textContent, messages.repeatBookEmpty[i]);
    assert.equal(id('wrong-content').hidden, true);
    await id('wrong-back').click();
    assert.equal(document.activeElement, id('lex-repeat'));
  });

  test(locale + ' · wrong-answer book sorts, shows metadata and starts a focused SRS round', async () => {
    const submitted = [];
    const items = [
      { word: 'newer', gloss: 'new meaning', last_forgot: noon, forgot_count: 3, last_grade: 'again', correct_streak: 1 },
      { word: 'older', gloss: 'old meaning', last_forgot: noon - 100, forgot_count: 1, last_grade: 'hard', correct_streak: 0 },
    ];
    const { id, document } = await app({
      lexicon_list: () => [],
      wrong_book: () => items,
      wrong_round: () => round('newer'),
      wrong_review_grade: ({ word, grade }) => { submitted.push([word, grade]); return stats(1); },
    }, locale);
    await id('lex-wrong').click();
    assert.equal(id('view-wrong').hidden, false);
    assert.equal(id('wrong-summary').textContent, messages.wrongBookSummary[i].replace('{count}', 2));
    assert.equal(id('wrong-rows').children.length, 2);
    assert.equal(id('wrong-rows').children[0].firstElementChild.firstElementChild.textContent, 'newer');
    assert.equal(id('wrong-rows').children[0].children[1].textContent, messages.wrongBookCount[i].replace('{count}', 3));
    assert.equal(id('wrong-rows').children[0].children[2].textContent, messages.again[i]);
    assert.equal(id('wrong-rows').children[0].children[3].textContent, '2026-12-30 12:00');
    assert.equal(document.activeElement, id('wrong-start'));
    await id('wrong-start').click();
    assert.equal(id('rv-title').textContent, messages.wrongReview[i]);
    keydownReveal(document, id);
    await document.querySelectorAll('.rv-grade')[2].click();
    assert.deepEqual(submitted, [['newer', 'good']]);
  });
}

for (const [i, locale] of ['en', 'zh-CN', 'zh-TW'].entries()) {
  test(locale + ' · stubborn words keep ranked order, grade only that round and refresh on return', async () => {
    const submitted = [];
    const items = [
      { word: 'river', gloss: 'stream', forgot_count: 6, last_grade: 'again', last_forgot: noon },
      { word: 'lake', gloss: 'water', forgot_count: 3, last_grade: 'good', last_forgot: 0 },
    ];
    let reads = 0, rounds = 0;
    const page = await app({
      lexicon_list: () => [],
      stubborn_book: () => { reads++; return items; },
      stubborn_round: () => { rounds++; return round('river', 'lake'); },
      stubborn_review_grade: ({ word, grade }) => {
        submitted.push([word, grade]);
        if (grade === 'again') items.find(item => item.word === word).forgot_count++;
        return stats(submitted.length, 12);
      },
    }, locale);
    const { id, document } = page;
    assert.equal(id('lex-stubborn').textContent, messages.stubbornBook[i]);
    await id('lex-stubborn').click();
    assert.equal(id('wrong-title').textContent, messages.stubbornBook[i]);
    assert.equal(id('view-wrong').getAttribute('aria-label'), messages.stubbornBook[i]);
    assert.equal(id('view-wrong').getAttribute('data-i18n-aria-label'), 'stubbornBook');
    assert.equal(id('wrong-summary').textContent, messages.stubbornBookSummary[i].replace('{count}', 2));
    assert.equal(id('wrong-tip').textContent, messages.stubbornBookTip[i]);
    assert.match(id('wrong-tip').textContent, /3.*30/);
    assert.equal(id('wrong-dictation').hidden, true);
    assert.equal(id('wrong-last-forgot').hidden, true);
    const rows = id('wrong-rows').children;
    assert.deepEqual(rows.map(row => row.firstElementChild.firstElementChild.textContent), ['river', 'lake']);
    assert.equal(rows[1].children.length, 3);
    assert.equal(rows[1].children[1].textContent, messages.wrongBookCount[i].replace('{count}', 3));
    assert.equal(rows[1].children[2].textContent, messages.good[i]);
    assert.ok(!rows[1].firstElementChild.querySelector('.wrong-streak'));
    assert.equal(document.activeElement, id('wrong-start'));

    await id('wrong-start').click();
    assert.equal(id('rv-title').textContent, messages.stubbornBook[i]);
    assert.equal(id('rv-queue').hidden, true);
    for (const [word, grade] of [['river', 0], ['lake', 2]]) {
      keydownReveal(document, id);
      assert.equal(id('rv-word').textContent, word);
      await grades(page)[grade].click();
    }
    assert.equal(rounds, 1);
    assert.deepEqual(submitted, [['river', 'again'], ['lake', 'good']]);
    assert.equal(id('rv-done').children[1].textContent, messages.stubbornReviewDone[i]);
    assert.ok(id('rv-done').textContent.includes(messages.stubbornReviewSummary[i].replace('{count}', 2)));
    assert.equal(id('rv-options').hidden, true);
    await id('rv-quit').click();
    assert.equal(reads, 2);
    assert.equal(id('view-wrong').hidden, false);
    assert.equal(id('wrong-rows').children[0].children[1].textContent, messages.wrongBookCount[i].replace('{count}', 7));
    await id('wrong-back').click();
    assert.equal(document.activeElement, id('lex-stubborn'));
  });

  test(locale + ' · stubborn empty state explains the threshold and blocks a round', async () => {
    let rounds = 0;
    const { id, document } = await app({
      stubborn_book: () => [],
      stubborn_round: () => { rounds++; return round(); },
    }, locale);
    await id('lex-stubborn').click();
    assert.equal(id('wrong-empty').hidden, false);
    assert.equal(id('wrong-empty-title').textContent, messages.stubbornBook[i]);
    assert.equal(id('wrong-empty-text').textContent, messages.stubbornBookEmpty[i]);
    assert.match(id('wrong-empty-text').textContent, /3/);
    assert.equal(id('wrong-content').hidden, true);
    assert.equal(document.activeElement, id('wrong-back'));
    await id('wrong-start').click();
    assert.equal(rounds, 0);
  });
}

test('consecutive misses retry on read or save failure and require reload on stale grades', async () => {
  let reads = 0, writes = 0;
  const page = await app({
    repeat_book: () => {
      if (!reads++) throw Error();
      return [{ word: 'pond', miss_streak: 2, forgot_count: 2, last_forgot: noon }];
    },
    repeat_round: () => round('pond'),
    repeat_review_grade: () => { throw writes++ ? 'repeatChanged' : 'reviewSaveFailed'; },
  });
  const { id, document, window } = page;
  function checkTranslations(target, key) {
    for (const [i, locale] of ['en', 'zh-CN', 'zh-TW'].entries()) {
      window.applyLanguage(locale);
      assert.equal(id(target).textContent, messages[key][i]);
    }
    window.applyLanguage('en');
  }
  await id('lex-repeat').click();
  checkTranslations('wrong-status', 'repeatBookLoadFailed');
  await id('wrong-refresh').click();
  await id('wrong-start').click();
  keydownReveal(document, id);
  await grades(page)[0].click();
  checkTranslations('rv-status', 'reviewSaveFailed');
  await grades(page)[0].click();
  checkTranslations('rv-status', 'repeatChanged');
  assert.equal(writes, 2);
  assert.equal(document.activeElement, id('rv-reload'));
});

test('a stale stubborn grade reloads only that list and handles a now empty round', async () => {
  const item = { word: 'lake', forgot_count: 3, last_forgot: 0, last_grade: '' };
  let rounds = 0;
  const page = await app({
    stubborn_book: () => rounds ? [] : [item],
    stubborn_round: () => ++rounds === 1 ? round('lake') : round(),
    stubborn_review_grade: () => { throw 'stubbornChanged'; },
  });
  const { id, document } = page;
  await id('lex-stubborn').click();
  assert.equal(id('wrong-rows').children[0].children[2].textContent, '—');
  await id('wrong-start').click();
  keydownReveal(document, id);
  await grades(page)[2].click();
  assert.equal(id('rv-status').textContent, messages.stubbornChanged[0]);
  assert.equal(document.activeElement, id('rv-reload'));
  await id('rv-reload').click();
  assert.equal(rounds, 2);
  assert.equal(id('view-wrong').hidden, false);
  assert.equal(id('wrong-empty').hidden, false);
  assert.equal(id('wrong-rows').children.length, 0);
  assert.equal(id('wrong-title').textContent, messages.stubbornBook[0]);
});

test('stubborn load retry and late responses cannot overwrite the wrong-answer book', async () => {
  const wait = deferred();
  let reads = 0;
  const { id, document } = await app({
    lexicon_list: () => [],
    stubborn_book: () => {
      if (++reads === 1) throw Error('synthetic load failure');
      return wait.promise;
    },
    wrong_book: () => [{ word: 'pond', forgot_count: 1, last_forgot: noon, last_grade: 'again' }],
  });
  await id('lex-stubborn').click();
  assert.equal(id('wrong-status').textContent, messages.stubbornBookLoadFailed[0]);
  assert.equal(document.activeElement, id('wrong-refresh'));
  const loading = id('wrong-refresh').click();
  assert.equal(id('wrong-status').textContent, messages.stubbornBookLoading[0]);
  await id('wrong-back').click();
  await id('lex-wrong').click();
  wait.resolve([]);
  await loading;
  assert.equal(id('wrong-title').textContent, messages.wrongBook[0]);
  assert.equal(id('view-wrong').getAttribute('aria-label'), messages.wrongBook[0]);
  assert.equal(id('wrong-dictation').hidden, false);
  assert.equal(id('wrong-last-forgot').hidden, false);
  assert.equal(id('wrong-rows').children[0].firstElementChild.firstElementChild.textContent, 'pond');
  assert.equal(document.activeElement, id('wrong-start'));
});

test('Escape during a stubborn rating waits for the write and restores the updated list once', async () => {
  const pending = deferred();
  let reads = 0, writes = 0;
  const page = await app({
    lexicon_list: () => [],
    stubborn_book: () => [{ word: 'pond', forgot_count: ++reads + 2, last_grade: 'again' }],
    stubborn_round: () => round('pond'),
    stubborn_review_grade: () => { writes++; return pending.promise; },
  });
  const { id, document, keydown } = page;
  await id('lex-stubborn').click();
  await id('wrong-start').click();
  keydownReveal(document, id);
  const rating = grades(page)[0].click();
  keydown('Escape');
  assert.equal(reads, 1);
  assert.equal(id('view-review').hidden, false);
  pending.resolve(stats(1));
  await rating;
  assert.equal(writes, 1);
  assert.equal(reads, 2);
  assert.equal(id('view-wrong').hidden, false);
  assert.equal(id('wrong-rows').children[0].children[1].textContent, messages.wrongBookCount[0].replace('{count}', 4));
  keydown('Escape');
  await flush();
  assert.equal(document.activeElement, id('lex-stubborn'));
});

function keydownReveal(document, id) {
  id('rv-show').click();
  assert.equal(id('rv-answer').hidden, false);
  assert.equal(document.activeElement, id('rv-answer'));
}

const noon = Date.UTC(2026, 11, 30, 12) / 1000;
class NoonDate extends Date { static now() { return noon * 1000; } }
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
    Date: NoonDate,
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
    Date: NoonDate,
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
  let reads = 0, now = noon * 1000;
  const { id } = await start('index', {}, {
    echo_today: () => {
      if (++reads === 1) return plan([], ['river']);
      if (reads === 2) return { ...plan(['river'], [], 15), as_of: noon + 60 };
      return late.promise;
    },
    echo_stats: () => stats(),
  }, undefined, undefined, {
    Date: class extends Date { static now() { return now; } },
    setTimeout: (fn, ms) => { timers.set(ms, fn); return ms; },
    clearTimeout: ms => timers.delete(ms),
  });
  await id('lex-today').click();
  assert.equal(id('queue-start').hidden, true);
  now += 60000;
  await timers.get(60000)();
  assert.equal(id('queue-start').hidden, false);
  const midnight = (43200 - 60) * 1000;
  now += midnight;
  const request = timers.get(midnight)();
  id('queue-start').click();
  assert.equal(timers.has(midnight), false);
  late.resolve(plan(['wrong']));
  await request;
  await timers.get(0)();
  checkDaily(id, 0, 0, 15, 2);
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

function checkDaily(id, i, done, goal, streak, queue = false) {
  const label = messages.reviewStats[i].replace('{done}', done).replace('{goal}', goal).replace('{streak}', streak);
  const meter = id('rv-goal-meter');
  assert.equal(id('rv-daily').hidden, false);
  assert.equal(id(queue ? 'rv-progress' : 'rv-stats').textContent, label);
  if (!queue) assert.ok(id('rv-stats').getAttribute('aria-label').includes(label));
  assert.equal(meter.getAttribute('aria-label'), messages.progressLabel[i]);
  assert.equal(meter.getAttribute('aria-valuetext'), label);
  assert.equal(meter.max, goal);
  assert.equal(meter.value, Math.min(goal, done));
  assert.equal(id('rv-goal-left').hidden, done >= goal);
  assert.equal(id('rv-goal-left').textContent, done >= goal ? '' : messages.reviewGoalLeft[i].replace('{left}', goal - done));
  assert.equal(id('rv-goal-met').getAttribute('role'), 'status');
  assert.equal(id('rv-goal-met').textContent, done >= goal ? messages.reviewGoalMet[i] : '');
  assert.equal(id('rv-daily').classList.contains('reached'), done >= goal);
}

for (const [i, locale] of ['en', 'zh-CN', 'zh-TW'].entries()) {
  test(locale + ' · only saved ratings reach the daily goal, once, without interrupting the round', async () => {
    const batch = round('alpha', 'beta');
    batch.progress = stats(14);
    let attempts = 0;
    const { id, document, keydown, emit } = await app({
      echo_round: () => batch,
      echo_review_grade: () => {
        if (++attempts === 1) throw Error('simulated disk failure');
        return stats(13 + attempts);
      },
    }, locale);
    await emit('open-review');
    checkDaily(id, i, 14, 15, 2);
    const met = id('rv-goal-met');
    let notices = 0;
    const text = Object.getOwnPropertyDescriptor(met, 'textContent');
    Object.defineProperty(met, 'textContent', {
      ...text, set(value) { if (value) notices++; text.set.call(this, value); },
    });
    keydown(' ');
    keydown('1');
    await flush();
    assert.equal(id('rv-status').textContent, messages.reviewSaveFailed[i]);
    checkDaily(id, i, 14, 15, 2);
    assert.equal(notices, 0);
    keydown('1');
    await flush();
    checkDaily(id, i, 15, 15, 2);
    assert.equal(document.activeElement, id('rv-show'));
    assert.equal(id('rv-progress').textContent, '2 / 2');
    assert.equal(id('rv-bar').firstElementChild.style.width, '50%');
    keydown(' ');
    keydown('3');
    await flush();
    checkDaily(id, i, 16, 15, 2);
    assert.equal(document.activeElement, id('rv-done'));
    id('rv-practice').click();
    keydown(' ');
    keydown('Enter');
    assert.equal(id('rv-done').children[1].textContent, messages.practiceDone[i]);
    checkDaily(id, i, 16, 15, 2);
    assert.equal(notices, 1);
    assert.equal(attempts, 3);
  });

  test(locale + ' · edit a goal in today’s queue and in a revealed card, then reopen with the saved goal', async () => {
    const saved = [];
    let goal = 15, grades = 0;
    const { id, keydown, document, emit } = await app({
      echo_today: () => plan(['alpha'], [], 8),
      echo_round: () => ({ cards: [], progress: stats(8, 0, goal) }),
      echo_review_grade: () => { grades++; },
      echo_set_goal: args => { saved.push(args.goal); goal = args.goal; return stats(8, 1, goal); },
    }, locale);
    await id('lex-today').click();
    checkDaily(id, i, 8, 15, 2, true);
    const edit = id('rv-goal-edit'), input = id('rv-goal-input');
    assert.equal(edit.textContent, messages.reviewGoalEdit[i]);
    edit.click();
    assert.equal(edit.getAttribute('aria-expanded'), 'true');
    assert.equal(document.activeElement, input);
    assert.equal(input.value, '15');
    assert.equal(id('rv-goal-save').textContent, messages.save[i]);
    assert.equal(id('rv-goal-cancel').textContent, messages.cancel[i]);
    for (const invalid of ['', '4', '101', '-10', '12.5', '1e1', 'NaN']) {
      input.value = invalid;
      await id('rv-goal-save').click();
      assert.equal(id('rv-goal-error').textContent, messages.reviewGoalInvalid[i]);
      assert.equal(input.getAttribute('aria-invalid'), 'true');
      checkDaily(id, i, 8, 15, 2, true);
    }
    assert.deepEqual(saved, []);
    input.value = '7';
    input.oninput();
    assert.equal(id('rv-goal-error').hidden, true);
    assert.equal(keydown('Enter'), true);
    await flush();
    assert.equal(document.activeElement, edit);
    assert.equal(keydown('Enter', { repeat: true }), true);
    assert.equal(edit.getAttribute('aria-expanded'), 'false');
    checkDaily(id, i, 8, 7, 2, true);
    id('queue-start').click();
    checkDaily(id, i, 8, 7, 2);
    keydown(' ');
    edit.click();
    assert.equal(input.value, '7');
    assert.equal(keydown('1'), false);
    assert.equal(keydown('ArrowLeft'), false);
    assert.equal(keydown('Enter', { isComposing: true }), false);
    input.value = '100';
    assert.equal(keydown('Escape'), true);
    assert.equal(id('rv-goal-editor').hidden, true);
    assert.equal(id('rv-answer').hidden, false);
    assert.deepEqual(saved, [7]);
    edit.click();
    assert.equal(input.value, '7');
    input.value = '100';
    await id('rv-goal-save').click();
    checkDaily(id, i, 8, 100, 2);
    assert.equal(id('rv-answer').hidden, false);
    assert.equal(id('rv-word').textContent, 'alpha');
    assert.equal(grades, 0);
    await emit('open-review');
    assert.equal(id('rv-card').hidden, true);
    checkDaily(id, i, 8, 100, 2);
    edit.click();
    input.value = '5';
    await id('rv-goal-save').click();
    checkDaily(id, i, 8, 5, 2);
    assert.equal(id('rv-done').children[1].textContent, messages.nothingDue[i]);
    assert.deepEqual(saved, [7, 100, 5]);
  });
}

test('failed goal saves keep the draft, retries serialize and late responses leave a new session alone', async () => {
  const late = deferred();
  let calls = 0, grades = 0;
  const { id, keydown, emit, document } = await app({
    echo_set_goal: () => { if (++calls === 1) throw Error('disk'); return late.promise; },
    echo_review_grade: () => { grades++; },
  });
  await emit('open-review');
  keydown(' ');
  id('rv-goal-edit').click();
  const input = id('rv-goal-input');
  input.value = '6';
  await id('rv-goal-save').click();
  assert.equal(input.value, '6');
  assert.equal(document.activeElement, input);
  assert.equal(id('rv-goal-error').textContent, messages.reviewGoalFailed[0]);
  checkDaily(id, 0, 0, 15, 2);
  const pending = id('rv-goal-save').click();
  assert.equal(input.readOnly, true);
  assert.equal(id('rv-goal-cancel').disabled, true);
  id('rv-goal-save').click();
  id('rv-stats').click();
  id('rv-answer').focus();
  keydown('4');
  assert.equal(calls, 2);
  assert.equal(grades, 0);
  await emit('open-review');
  late.resolve(stats(8, 0, 6));
  await pending;
  checkDaily(id, 0, 0, 15, 2);
  assert.equal(id('rv-goal-editor').hidden, true);
  assert.equal(document.activeElement, id('rv-show'));
});

test('a queue refresh started before a goal save cannot restore the old target', async () => {
  const late = deferred();
  let refresh, reads = 0;
  const { id } = await start('index', {}, {
    echo_today: () => ++reads === 1 ? plan(['alpha'], ['beta'], 9) : late.promise,
    echo_set_goal: ({ goal }) => stats(9, 1, goal),
  }, undefined, undefined, {
    Date: NoonDate,
    setTimeout: (fn, ms) => { if (ms === 60000) refresh = fn; return ms; },
  });
  await id('lex-today').click();
  const pending = refresh();
  id('rv-goal-edit').click();
  id('rv-goal-input').value = '9';
  await id('rv-goal-save').click();
  late.resolve(plan(['alpha', 'beta'], [], 9));
  await pending;
  checkDaily(id, 0, 9, 9, 2, true);
  id('queue-start').click();
  checkDaily(id, 0, 9, 9, 2);
  assert.equal(id('rv-progress').textContent, '1 / 2');
});

test('UTC midnight refresh preserves a revealed card and draft, and never replaces a newer grade', async () => {
  const timers = new Map(), late = deferred();
  const day = 86400000;
  let now = noon * 1000 + day / 2 - 1500, reads = 0;
  const { id, keydown, emit, document } = await start('index', {}, {
    echo_round: () => ({ ...round('alpha'), progress: stats(16) }),
    echo_stats: () => ++reads === 1 ? stats() : late.promise,
    echo_review_grade: () => ({ ...stats(1), current_streak: 3 }),
    lexicon_list: () => [],
  }, undefined, undefined, {
    Date: class extends Date { static now() { return now; } },
    setTimeout: (fn, ms) => { timers.set(ms, fn); return ms; },
    clearTimeout: ms => timers.delete(ms),
  });
  await emit('open-review');
  checkDaily(id, 0, 16, 15, 2);
  keydown(' ');
  id('rv-goal-edit').click();
  id('rv-goal-input').value = '23';
  now += 1500;
  await timers.get(1500)();
  checkDaily(id, 0, 0, 15, 2);
  assert.equal(document.activeElement, id('rv-goal-input'));
  assert.equal(id('rv-goal-input').value, '23');
  assert.equal(id('rv-answer').hidden, false);
  id('rv-goal-cancel').click();
  now += day;
  const pending = timers.get(day)();
  keydown('3');
  await flush();
  late.resolve(stats());
  await pending;
  checkDaily(id, 0, 1, 15, 3);
  await id('rv-quit').click();
  assert.equal(timers.has(day), false);
  assert.equal(id('rv-daily').hidden, true);
});

test('custom target retry and quick presets update both daily progress and the completed summary', async () => {
  let failed = false;
  const saved = [];
  const { id, keydown, emit } = await app({
    echo_review_grade: () => stats(15),
    echo_set_goal: ({ goal }) => {
      if (!failed) { failed = true; throw Error('disk'); }
      saved.push(goal);
      return stats(15, 0, goal);
    },
  });
  await emit('open-review');
  keydown(' ');
  keydown('3');
  await flush();
  id('rv-goal-edit').click();
  const input = id('rv-goal-input');
  input.value = '24';
  await id('rv-goal-save').click();
  checkDaily(id, 0, 15, 15, 2);
  assert.equal(input.value, '24');
  await id('rv-goal-save').click();
  checkDaily(id, 0, 15, 24, 2);
  assert.equal(id('rv-goal-error').hidden, true);
  assert.match(id('rv-done').lastElementChild.textContent, /15\/24/);
  id('rv-goal-edit').click();
  await id('rv-goal-save').click(); // unchanged value, no write
  for (const next of [10, 15, 20, 30, 10]) {
    id('rv-stats').focus();
    assert.equal(keydown('Enter', { repeat: true }), true);
    await id('rv-stats').click();
    checkDaily(id, 0, 15, next, 2);
    assert.ok(id('rv-done').lastElementChild.textContent.includes('15/' + next));
  }
  assert.deepEqual(saved, [24, 10, 15, 20, 30, 10]);
});

test('midnight retries a failed read on an empty round and ignores a response after leaving', async () => {
  const timers = new Map(), late = deferred();
  let reads = 0;
  const { id, emit } = await start('index', {}, {
    echo_round: () => ({ cards: [], progress: stats(15) }),
    echo_stats: () => {
      if (++reads === 1) throw Error('unavailable');
      return reads === 2 ? { ...stats(), current_streak: 0 } : late.promise;
    },
    lexicon_list: () => [],
  }, undefined, undefined, {
    Date: class extends Date { static now() { return noon * 1000; } },
    setTimeout: (fn, ms) => { timers.set(ms, fn); return ms; },
    clearTimeout: ms => timers.delete(ms),
  });
  await emit('open-review');
  await timers.get(43200000)();
  await timers.get(60000)();
  checkDaily(id, 0, 0, 15, 0);
  const pending = timers.get(43200000)();
  await id('rv-quit').click();
  late.resolve(stats(30));
  await pending;
  assert.equal(id('rv-daily').hidden, true);
  assert.equal(id('rv-goal-met').textContent, '');
  assert.equal(timers.has(43200000), false);
});

function midnightClock() {
  const timers = new Map();
  const clock = {
    now: (noon + 43200) * 1000 - 1000,
    browser: {
      Date: class extends Date { static now() { return clock.now; } },
      setTimeout: (fn, ms) => { timers.set(ms, fn); return ms; },
      clearTimeout: ms => timers.delete(ms),
    },
    async tick(ms) {
      const fn = timers.get(ms);
      assert.ok(fn, 'expected a refresh after ' + ms + ' ms');
      timers.delete(ms);
      clock.now += ms;
      await fn();
    },
  };
  return clock;
}

test('opening Echo across midnight refreshes the old snapshot before the next day', async () => {
  const clock = midnightClock();
  const { id, emit } = await start('index', {}, {
    echo_round: () => {
      clock.now += 1000;
      return { ...round('alpha'), progress: stats(15) };
    },
    echo_stats: () => stats(),
  }, undefined, undefined, clock.browser);
  await emit('open-review');
  await clock.tick(0);
  checkDaily(id, 0, 0, 15, 2);
  id('rv-show').click();
  assert.equal(id('rv-word').textContent, 'alpha');
});

for (const action of ['goal', 'grade']) {
  test('a late ' + action + ' response across UTC midnight rechecks progress without replaying the write', async () => {
    const clock = midnightClock(), late = deferred();
    let writes = 0;
    const goal = action === 'goal' ? 7 : 15;
    const { id, emit, keydown } = await start('index', {}, {
      echo_round: () => ({ ...round('alpha'), progress: stats(14) }),
      echo_stats: () => stats(0, 0, goal),
      echo_set_goal: () => { writes++; return late.promise; },
      echo_review_grade: () => { writes++; return late.promise; },
    }, undefined, undefined, clock.browser);
    await emit('open-review');
    keydown(' ');
    if (action === 'goal') {
      id('rv-goal-edit').click();
      id('rv-goal-input').value = String(goal);
      id('rv-goal-save').click();
    } else keydown('3');
    await clock.tick(1000);
    checkDaily(id, 0, 0, goal, 2);
    late.resolve(stats(action === 'goal' ? 14 : 15, 0, goal));
    await flush();
    await clock.tick(0);
    checkDaily(id, 0, 0, goal, 2);
    assert.equal(writes, 1);
    assert.equal(id('rv-done').hidden, action === 'goal');
    assert.equal(id('rv-answer').hidden, action === 'grade');
  });
}

test('a failed midnight queue refresh retries without losing the draft or its focus', async () => {
  const clock = midnightClock();
  let reads = 0;
  const { id, document } = await start('index', {}, {
    echo_today: () => {
      if (++reads === 2) throw Error('offline');
      return { ...plan(['alpha'], [], reads === 1 ? 15 : 0), as_of: clock.now / 1000, next_due: null };
    },
  }, undefined, undefined, clock.browser);
  await id('lex-today').click();
  id('rv-goal-edit').click();
  id('rv-goal-input').value = '27';
  await clock.tick(1000);
  assert.equal(id('rv-reload').hidden, false);
  await clock.tick(60000);
  checkDaily(id, 0, 0, 15, 2, true);
  assert.equal(id('rv-status').hidden, true);
  assert.equal(id('rv-reload').hidden, true);
  assert.equal(document.activeElement, id('rv-goal-input'));
  assert.equal(id('rv-goal-input').value, '27');
});

test('an earlier midnight read cannot cancel the fresh read after a delayed rating', async () => {
  const clock = midnightClock(), pendingGrade = deferred(), firstRead = deferred();
  let reads = 0;
  const saved = { ...stats(1), current_streak: 3 };
  const { id, emit, keydown } = await start('index', {}, {
    echo_round: () => round('alpha'),
    echo_review_grade: () => pendingGrade.promise,
    echo_stats: () => ++reads === 1 ? firstRead.promise : saved,
  }, undefined, undefined, clock.browser);
  await emit('open-review');
  keydown(' ');
  keydown('3');
  const pending = clock.tick(1000);
  pendingGrade.resolve(saved);
  await flush();
  firstRead.resolve(stats());
  await pending;
  await clock.tick(0);
  checkDaily(id, 0, 1, 15, 3);
  assert.match(id('rv-done').lastElementChild.textContent, /1\/15/);
});


test('dictation feedback and retry labels follow language changes without replaying a grade', async () => {
  let calls = 0;
  const { id, window } = await app({
    echo_today: () => plan(['river', 'lake']),
    echo_review_grade: () => {
      if (++calls === 1) throw 'reviewSaveFailed';
      return { ...stats(1), undo_id: '9' };
    },
  });
  await id('lex-today').click();
  await id('queue-dictation').click();
  const input = id('rv-dictation-input'), check = id('rv-dictation-check');
  await check.click();
  window.applyLanguage('zh-CN');
  assert.equal(id('rv-dictation-feedback').textContent, messages.dictationEmpty[1]);
  input.value = 'rivar';
  await check.click();
  for (const [i, locale] of ['en', 'zh-CN', 'zh-TW'].entries()) {
    window.applyLanguage(locale);
    assert.equal(id('rv-status').textContent, messages.dictationGradeSaveFailed[i]);
    assert.ok(id('rv-status').textContent.includes(check.textContent));
    assert.equal(input.value, 'rivar');
    assert.equal(check.disabled, false);
    assert.equal(calls, 1);
  }
  await check.click();
  window.applyLanguage('en');
  assert.equal(id('rv-dictation-feedback').textContent, messages.dictationIncorrect[0].replace('{word}', 'river'));
  assert.equal(id('rv-progress').textContent, '2 / 2');
  input.value = 'lake';
  await check.click();
  window.applyLanguage('zh-TW');
  assert.equal(id('rv-dictation-feedback').textContent, messages.dictationCorrect[2].replace('{word}', 'lake'));
  assert.ok(id('rv-done').textContent.includes(messages.dictationSummary[2]
    .replace('{correct}', 1).replace('{wrong}', 1).replace('{skipped}', 0)));
  assert.equal(calls, 3);
});

test('dictation saves first differing positions, duration and receipt only on the final grade', async () => {
  const calls = [];
  const { id } = await app({
    echo_today: () => plan(['river', 'lake', 'pond', 'bank']),
    echo_review_grade: args => {
      calls.push(structuredClone(args));
      return { ...stats(calls.length), undo_id: String(calls.length) };
    },
  });
  await id('lex-today').click();
  await id('queue-dictation').click();
  for (const value of [' RiZer ', 'lak', 'pondd', 'BANK']) {
    id('rv-dictation-input').value = value;
    await id('rv-dictation-check').click();
  }
  assert.equal(calls.length, 4);
  assert.ok(calls.slice(0, 3).every(args => !args.dictation));
  const final = calls[3].dictation;
  assert.equal(final.prior, '3');
  assert.match(final.id, /^\d+-\d+$/);
  assert.ok(Number.isSafeInteger(final.duration_ms) && final.duration_ms >= 0);
  assert.deepEqual(final.answers, [
    { word: 'river', outcome: 'again', position: 3 },
    { word: 'lake', outcome: 'again', position: 4 },
    { word: 'pond', outcome: 'again', position: 5 },
    { word: 'bank', outcome: 'good', position: null },
  ]);
  assert.ok(!JSON.stringify(final).includes('RiZer'));
});

test('dictation retries a failed final skip without regrading and blocks stale completion', async () => {
  const submissions = [];
  const { id } = await app({
    echo_today: () => plan(['river', 'lake']),
    echo_review_grade: () => ({ ...stats(1), undo_id: '6' }),
    finish_skipped_dictation: ({ dictation }) => {
      submissions.push(structuredClone(dictation));
      throw submissions.length === 1 ? 'reviewSaveFailed' : 'dictationChanged';
    },
  });
  await id('lex-today').click();
  await id('queue-dictation').click();
  id('rv-dictation-input').value = 'river';
  await id('rv-dictation-check').click();
  await id('rv-dictation-skip').click();
  assert.equal(id('rv-status').textContent, messages.dictationHistorySaveFailed[0]);
  assert.equal(id('rv-done').hidden, true);
  await id('rv-dictation-skip').click();
  assert.equal(id('rv-status').textContent, messages.dictationChanged[0]);
  assert.equal(id('rv-reload').hidden, false);
  assert.equal(submissions[0].id, submissions[1].id);
  assert.equal(submissions[0].prior, '6');
  assert.equal(submissions[0].answers[1].outcome, 'skip');
});

test('today queue dictation hides the word, validates, tolerates case and spaces, and skips without grading', async () => {
  const submitted = [];
  const cards = round('river', 'lake').cards;
  cards[0].gloss = 'a stream of water';
  cards[0].definition = 'river /ˈrɪvər/\nA natural stream of water';
  const makePlan = () => {
    const value = plan(['river', 'lake']);
    value.round.cards = cards;
    return value;
  };
  const { id } = await app({
    echo_today: makePlan,
    echo_review_grade: ({ word, grade }) => { submitted.push([word, grade]); return stats(submitted.length); },
  });
  await id('lex-today').click();
  assert.equal(id('queue-dictation').hidden, false);
  await id('queue-dictation').click();
  assert.equal(id('rv-title').textContent, messages.dictationReview[0]);
  assert.equal(id('rv-prompt').classList.contains('dictation-hidden'), true);
  assert.equal(id('rv-prompt').hidden, true);
  assert.equal(id('rv-answer').hidden, true);
  assert.equal(id('rv-word').textContent, '');
  assert.equal(id('rv-dictation-gloss').textContent, 'a stream of water');
  assert.match(id('rv-dictation-clues').textContent, /rɪvər|natural stream/);
  assert.equal(id('rv-dictation-input').value, '');
  await id('rv-dictation-check').click();
  assert.equal(id('rv-dictation-feedback').textContent, messages.dictationEmpty[0]);
  assert.deepEqual(submitted, []);
  id('rv-dictation-input').value = '  RIVER  ';
  await id('rv-dictation-check').click();
  assert.deepEqual(submitted, [['river', 'good']]);
  assert.equal(id('rv-dictation-input').value, '');
  assert.equal(id('rv-dictation-feedback').hidden, false);
  assert.equal(id('rv-dictation-feedback').textContent, messages.dictationCorrect[0].replace('{word}', 'river'));
  await id('rv-dictation-skip').click();
  assert.equal(id('rv-dictation-feedback').hidden, true);
  assert.match(id('rv-done').textContent, /1 correct/);
  assert.match(id('rv-done').textContent, /1 skipped/);
  assert.deepEqual(submitted, [['river', 'good']]);
});

test('today dictation uses the displayed batch, ignores repeat submissions and unlocks the next card', async () => {
  const pending = deferred();
  const submitted = [];
  let reads = 0;
  const { id, document, keydown } = await app({
    echo_today: () => ++reads === 1 ? plan(['river', 'lake']) : plan(['ocean']),
    echo_review_grade: ({ word, grade }) => {
      submitted.push([word, grade]);
      return submitted.length === 1 ? pending.promise : stats(2);
    },
  });
  await id('lex-today').click();
  await id('queue-dictation').click();
  assert.equal(reads, 1);
  const input = id('rv-dictation-input'), check = id('rv-dictation-check');
  document.activeElement = document.body;
  keydown(' ');
  assert.equal(id('rv-answer').hidden, true);
  assert.equal(id('rv-word').textContent, '');
  input.focus();
  input.value = 'river';
  const saving = check.click();
  assert.equal(check.disabled, true);
  check.click();
  id('rv-dictation-skip').click();
  assert.deepEqual(submitted, [['river', 'good']]);
  pending.resolve(stats(1));
  await saving;
  assert.equal(document.activeElement, input);
  assert.equal(input.disabled, false);
  assert.equal(input.readOnly, false);
  assert.equal(check.disabled, false);
  input.value = 'lake';
  input.oninput();
  assert.equal(id('rv-dictation-feedback').hidden, true);
  await check.click();
  assert.deepEqual(submitted, [['river', 'good'], ['lake', 'good']]);
  assert.match(id('rv-done').textContent, /2 correct · 0 incorrect · 0 skipped/);
});

test('wrong-answer dictation shows the correct spelling and maps a miss to Again once', async () => {
  const submitted = [];
  const { id } = await app({
    wrong_book: () => [{ word: 'resilient', gloss: 'able to recover', last_forgot: noon, forgot_count: 1, last_grade: 'again', correct_streak: 0 }],
    wrong_round: () => round('resilient'),
    wrong_review_grade: ({ word, grade }) => { submitted.push([word, grade]); return stats(1); },
  });
  await id('lex-wrong').click();
  await id('wrong-dictation').click();
  id('rv-dictation-input').value = 'resistant';
  await id('rv-dictation-check').click();
  assert.deepEqual(submitted, [['resilient', 'again']]);
  assert.equal(id('rv-dictation-feedback').hidden, false);
  assert.equal(id('rv-dictation-feedback').textContent, messages.dictationIncorrect[0].replace('{word}', 'resilient'));
  assert.match(id('rv-done').textContent, /1 incorrect/);
  await id('rv-quit').click();
  assert.equal(id('rv-dictation-feedback').hidden, true);
});

test('wrong-answer dictation has an empty state with no start action', async () => {
  const { id } = await app({ wrong_book: () => [] });
  await id('lex-wrong').click();
  assert.equal(id('wrong-empty').hidden, false);
  assert.equal(id('wrong-content').hidden, true);
});
