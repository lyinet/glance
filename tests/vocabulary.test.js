const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');
const { bands, total, rate, estimate, round, daily, validRecord } = require('../ui/lib/vocabulary-test.js');
const bank = bands.flatMap(b => b.groups.flat());

test('vocabulary · unique targets, localized distinct choices and adaptive direction', () => {
  assert.equal(new Set(bank.map(w => w[0])).size, 75);
  for (const w of bank) {
    assert.equal(w.length, 4);
    assert.match(w[1], /^[a-z]/);
    for (const meaning of w.slice(2)) assert.match(meaning, /\p{Script=Han}/u);
  }
  for (const know of [true, false]) {
    const quiz = round(() => 0.4);
    const visited = new Set();
    for (let i = 1; i <= total; i++) {
      const { target, number, choices, band } = quiz.card;
      assert.equal(i, number);
      if (i === 2) assert.equal(band, know ? 2 : 0);
      assert.ok(choices.includes(target));
      for (let k = 1; k < 4; k++) assert.equal(new Set(choices.map(w => w[k])).size, 4);
      assert.equal(visited.has(target), false);
      visited.add(target);
      assert.equal(quiz.results, null);
      quiz.answer(know ? target : null);
    }
    assert.ok(quiz.results.every(s => s.seen >= 3));
    assert.equal(quiz.card, null);
    const result = estimate(quiz.results);
    assert.equal(result.size, know ? 8000 : 0);
    assert.equal(result.band, know ? 4 : 0);
  }
});

test('vocabulary · chance correction, unknowns, weighted sizes and all wrong', () => {
  assert.equal(rate({ seen: 4, checked: 4, hits: 1 }), 0);
  assert.equal(rate({ seen: 4, checked: 1, hits: 1 }), 0.25);
  assert.equal(rate({ seen: 4, checked: 4, hits: 2 }), 1 / 3);
  const scores = [4, 4, 3, 2, 0].map(hits => ({ seen: 4, checked: hits, hits }));
  assert.deepEqual(estimate(scores), { size: 3750, band: 3, rates: [1, 1, 0.75, 0.5, 0] });
  assert.ok(validRecord({ scores, at: 1, load: null }));
  assert.equal(validRecord({ scores: scores.slice(0, 4), at: 1, load: null }), false);
  const quiz = round();
  while (quiz.card) quiz.answer(quiz.card.choices.find(w => w !== quiz.card.target));
  assert.ok(quiz.results.every(s => s.checked === s.seen && !s.hits));
  assert.equal(estimate(quiz.results).size, 0);
});

test('vocabulary · daily advice respects goal, completed reviews, due load and provisional band', () => {
  const load = { goal: 15, done: 1, due: 2 };
  assert.equal(daily(0, load), 4);
  assert.equal(daily(4, load), 12);
  assert.equal(daily(2, { ...load, due: 10 }), 4);
  assert.equal(daily(4, { ...load, due: 50 }), 0);
  assert.equal(daily(4, null), 3);
});

const key = 'glance.vocabulary.v1';
function memory() {
  const data = new Map();
  return { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
}
function forecast() {
  return {
    current_goal: 15, today_reviewed: 4,
    days: Array.from({ length: 14 }, (_, i) => ({
      date: new Date(Date.now() + i * 86400000).toISOString().slice(0, 10), due: i ? 0 : 9,
    })),
  };
}
async function open(lang, store = memory(), load = forecast) {
  const app = await start('index', { ui_lang: lang }, {
    lexicon_list: () => [], review_goal_forecast: load,
  }, undefined, undefined, { localStorage: store });
  await app.id('btn-book').click();
  await app.id('lex-vocab').click();
  return { ...app, store };
}

async function complete({ id }, column, skip = false) {
  await id('vocab-start').click();
  for (let i = 0; i < total; i++) {
    assert.equal(id('vocab-card').hidden, false);
    assert.equal(id('vocab-choices').children.length, 0);
    if (skip) await id('vocab-skip').click();
    else {
      const word = id('vocab-word').textContent;
      await id('vocab-know').click();
      const choices = id('vocab-choices').children;
      assert.equal(choices.length, 4);
      const answer = bank.find(w => w[0] === word)[column + 1];
      await choices.find(node => node.textContent === answer).click();
    }
  }
  assert.equal(id('vocab-result').hidden, false);
}

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test('vocabulary · ' + (lang || 'default English') + ' · complete, load, trend and restart', async () => {
    const app = await open(lang);
    const { id, locale, store } = app;
    assert.equal(locale(), lang || 'en');
    assert.equal(id('view-vocab').hidden, false);
    assert.equal(id('lex-vocab').textContent, messages.vocabTitle[i]);
    await complete(app, i, true);
    await complete(app, i);
    const rows = JSON.parse(store.getItem(key));
    assert.equal(rows.length, 2);
    assert.deepEqual(rows[0].load, { goal: 15, done: 4, due: 9 });
    assert.equal(estimate(rows[0].scores).size, 8000);
    assert.equal(estimate(rows[1].scores).size, 0);
    assert.ok(id('vocab-result').textContent.includes(messages.vocabDaily[i].replace('{count}', '2')));
    assert.match(id('vocab-result').textContent, /5001–8000/);
    const later = await open('zh-TW', store);
    const details = later.id('vocab-history').firstElementChild;
    assert.match(details.textContent, /\+8000/);
    details.open = true;
    details.ontoggle();
    assert.equal(details.lastElementChild.children.length, 5);
    assert.ok(details.textContent.includes(messages.vocabDaily[2].replace('{count}', '2')));
  });
}

test('vocabulary · Escape during verification discards progress and stale answers', async () => {
  const app = await open();
  const { id, store, document, keydown } = app;
  id('vocab-start').click();
  await id('vocab-skip').click();
  id('vocab-know').click();
  const stale = id('vocab-choices').firstElementChild;
  keydown('Escape');
  await flush();
  assert.equal(document.activeElement, id('lex-vocab'));
  await id('lex-vocab').click();
  id('vocab-start').click();
  id('vocab-know').click();
  await stale.click();
  assert.match(id('vocab-progress').textContent, /Word 1 of 20/);
  assert.equal(store.getItem(key), null);
});

test('vocabulary · history cap, stale SRS fallback and unreadable storage preserved', async () => {
  const store = memory();
  const row = { scores: bands.map(() => ({ seen: 4, checked: 0, hits: 0 })), at: 1, load: null };
  store.setItem(key, JSON.stringify(Array(50).fill(row)));
  const app = await open(undefined, store, () => ({ ...forecast(), current_goal: -1 }));
  await complete(app, 0, true);
  assert.equal(JSON.parse(store.getItem(key)).length, 50);
  assert.ok(app.id('vocab-result').textContent.includes(messages.vocabFallback[0]));
  store.setItem(key, '[{"at":0}]');
  await complete(app, 0, true);
  assert.equal(store.getItem(key), '[{"at":0}]');
  assert.equal(app.id('vocab-status').textContent, messages.vocabSaveFailed[0]);
  store.getItem = () => null;
  store.setItem = () => { throw new Error('full'); };
  await complete(app, 0, true);
  assert.equal(app.id('vocab-status').textContent, messages.vocabSaveFailed[0]);
});
