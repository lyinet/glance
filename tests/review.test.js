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
