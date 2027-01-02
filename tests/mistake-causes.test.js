// Synthetic cards, storage, speech and command receipts only.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const { valid, summarize } = require('../ui/lib/mistake-causes.js');
const messages = require('../ui/lib/messages.js');

const marker = { word: 'lantern', added: 10, reviews: 2, due: 800 };
const card = {
  ...marker, gloss: '灯笼', definition: '', encounters: 3, last_seen: 10, stage: 2, tags: [],
  sightings: [{ sentence: 'The lantern lit our path.', ts: 12 }],
  preview: { again: 1, hard: 2, good: 4, easy: 7 },
};
const book = [card, ...[['river', '河流'], ['shore', '河岸'], ['valley', '山谷']].map(([word, gloss]) =>
  ({ ...card, word, gloss, sightings: [] }))];
const progress = { today_reviewed: 0, daily_goal: 15, current_streak: 0, due_count: 0 };
const saved = { ...progress, today_reviewed: 1, undo_id: 'test' };
const tag = (cause, word = 'lantern') => ({ word, cause, correct: false, retry: null, at: 10 });
const outcome = (retry, correct) => ({ ...tag(null), correct, retry });
const key = 'glance.mistake-causes.v1';
function memory(seed = []) {
  const items = new Map([[key, JSON.stringify(seed)]]);
  return { getItem: k => items.get(k) ?? null, setItem: (k, v) => items.set(k, v), rows: () => JSON.parse(items.get(key)) };
}

async function open({ lang, store = memory(), handlers = {} } = {}) {
  const requests = [], ratings = [], sent = [];
  const app = await start('index', { ui_lang: lang }, {
    lexicon_list: () => structuredClone(book),
    cause_round({ words }) {
      requests.push([...words]);
      return { checks: [marker], round: { cards: [card], progress } };
    },
    cause_review_grade(args) { ratings.push(structuredClone(args)); return saved; },
    echo_undo_grade: () => progress,
    ...handlers,
  }, undefined, undefined, {
    localStorage: store, SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    speechSynthesis: { speak: utterance => sent.push(utterance), cancel() {} },
  });
  const { id } = app;
  await id('btn-book').click();
  const panel = () => id('lex-causes').click();
  const practice = () => id('cause-list').children[0].children[3];
  const grade = async index => { id('rv-show').click(); await id('rv-grades').children[index].click(); };
  return { ...app, panel, practice, grade, requests, ratings, sent, store };
}

test('causes · one word can improve independently in two causes, ties are recent first', () => {
  const rows = [tag('context', 'shore'), outcome('context', true), tag('context'), tag('meaning'),
    tag('context', 'river'), tag('context', 'RIVER'), tag('context', 'gone'), tag('context', 'old')];
  assert.ok(rows.every(valid));
  assert.ok(!valid({ ...tag('other'), correct: true }));
  const groups = summarize(rows, [...book, { word: 'gone', archived: true }, { word: 'old', stage: 8 }]);
  assert.deepEqual(groups[0], { kind: 'context', words: ['river', 'shore'], count: 6, attempts: 1, improved: 1 });
  assert.deepEqual(groups[1].words, ['lantern']);
  assert.deepEqual(summarize([tag('context'), ...rows], book)[0].words, ['river', 'lantern', 'shore']);
});

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test('causes · ' + (lang || 'default English') + ' · tag a miss, change cause, practice and reopen', async () => {
    const { id, panel, practice, requests, ratings, locale, grade, store } = await open({ lang });
    assert.equal(locale(), lang || 'en');
    assert.equal(id('lex-causes').textContent, messages.causeTitle[i]);
    await id('lex-guess').click();
    id('guess-choices').children.find(b => b.textContent !== '灯笼').click();
    assert.equal(id('cause-bar').hidden, false);
    assert.match(id('cause-question').textContent, /lantern/);
    const buttons = id('cause-choices').children;
    assert.deepEqual(buttons.map(b => b.textContent), ['Spelling', 'Meaning', 'Listening', 'Context'].map(k => messages['cause' + k][i]));
    buttons[0].click();
    buttons[0].click();
    assert.deepEqual(store.rows(), []);
    buttons[1].click();
    buttons[3].click();
    assert.equal(store.rows().length, 1);
    assert.equal(store.rows()[0].cause, 'context');
    await id('guess-back').click();
    buttons[0].click();
    assert.equal(id('cause-bar').hidden, true);
    await panel();
    assert.equal(id('view-causes').hidden, false);
    assert.ok(id('cause-weak').textContent.includes(messages.causeContext[i]));
    assert.match(id('cause-list').textContent, /100%/);
    await practice().click();
    assert.deepEqual(requests, [['lantern']]);
    assert.equal(id('view-review').hidden, false);
    assert.match(id('rv-prompt').textContent, /lit our path/);
    await grade(2);
    assert.deepEqual(ratings, [{ check: marker, word: 'lantern', grade: 'good' }]);
    assert.match(id('rv-done').textContent, /1\/1/);
    await id('rv-quit').click();
    assert.equal(practice().disabled, true);
    const fresh = await open({ lang, store });
    await fresh.panel();
    assert.ok(fresh.id('cause-records').textContent.includes(messages.causeRecovered[i]));
    assert.equal(fresh.practice().disabled, true);
    await fresh.id('cause-back').click();
    assert.equal(fresh.document.activeElement, fresh.id('lex-causes'));
  });
}

test('causes · spelling retry, native undo, skip and a failed save have distinct effects', async () => {
  let attempts = 0;
  const { id, panel, practice, store } = await open({ store: memory([tag('spelling')]), handlers: {
    cause_review_grade(args) {
      if (!attempts++) throw 'reviewSaveFailed';
      assert.deepEqual(structuredClone(args), { word: 'lantern', grade: 'again', check: marker });
      return saved;
    },
  } });
  await panel();
  await practice().click();
  assert.equal(id('rv-dictation').hidden, false);
  id('rv-dictation-input').value = 'lantren';
  await id('rv-dictation-check').click();
  assert.equal(store.rows().length, 1);
  await id('rv-dictation-check').click();
  assert.match(id('rv-done').textContent, /0\/1/);
  id('cause-choices').children[1].click();
  assert.equal(store.rows()[0].cause, 'meaning');
  assert.equal(store.rows()[0].retry, 'spelling');
  await id('rv-undo').click();
  assert.deepEqual(store.rows(), [tag('spelling')]);
  assert.equal(id('cause-bar').hidden, true);
  await id('rv-dictation-skip').click();
  assert.deepEqual(store.rows(), [tag('spelling')]);
  await id('rv-quit').click();
  assert.equal(practice().disabled, false);
});

test('causes · listening conceals answer, plays once and records a failed retry without a new label', async () => {
  const { panel, practice, id, sent, grade, store } = await open({ store: memory([tag('listening')]) });
  await panel();
  await practice().click();
  assert.doesNotMatch(id('rv-prompt').textContent, /lantern/);
  id('cause-play').click();
  assert.equal(sent[0].text, 'lantern');
  sent[0].onend();
  await flush();
  await grade(0);
  assert.equal(store.rows()[0].correct, false);
  await id('rv-quit').click();
  assert.equal(practice().disabled, false);
  assert.match(id('cause-list').textContent, /0\/1/);
});

test('causes · reject a swapped queue and keep a successful late result on quit', async () => {
  let accept, swapped = true;
  const { panel, practice, id, grade, store } = await open({ store: memory([tag('meaning')]), handlers: {
    cause_round: () => ({ checks: [marker], round: { cards: [swapped ? book[1] : card], progress } }),
    cause_review_grade: () => new Promise(resolve => { accept = resolve; }),
  } });
  await panel();
  await practice().click();
  assert.equal(id('rv-reload').hidden, false);
  swapped = false;
  await id('rv-reload').click();
  assert.match(id('rv-prompt').textContent, /lantern/);
  const wait = grade(2);
  id('rv-quit').click();
  accept(saved);
  await wait;
  assert.equal(id('view-causes').hidden, false);
  assert.equal(store.rows()[0].retry, 'meaning');
  assert.equal(practice().disabled, true);
});

test('causes · corrupt local history is never overwritten', async () => {
  const store = memory([{ invalid: true }]);
  const { panel, id } = await open({ store });
  await panel();
  assert.equal(id('cause-status').textContent, messages.causeUnsaved[0]);
  assert.equal(id('cause-weak').textContent, messages.causeEmpty[0]);
  assert.deepEqual(store.rows(), [{ invalid: true }]);
});

for (const action of ['meaning', 'spelling', 'undo']) {
  test('causes · settings during ' + action + ' preserves the native result without reopening review', async () => {
    let finish;
    const wait = new Promise(resolve => { finish = resolve; });
    const kind = action === 'undo' ? 'meaning' : action;
    const { id, panel, practice, store, grade } = await open({ store: memory([tag(kind)]), handlers: {
      cause_review_grade: () => action === 'undo' ? saved : wait,
      echo_undo_grade: () => wait,
    } });
    await panel();
    await practice().click();
    let pending;
    if (action === 'undo') {
      await grade(2);
      pending = id('rv-undo').click();
    } else if (action === 'spelling') {
      id('rv-dictation-input').value = 'lantern';
      pending = id('rv-dictation-check').click();
    } else pending = grade(2);
    await id('btn-settings').click();
    finish(action === 'undo' ? progress : saved);
    await pending;
    assert.equal(id('view-settings').hidden, false);
    assert.equal(id('cause-bar').hidden, true);
    if (action === 'undo') assert.deepEqual(store.rows(), [tag(kind)]);
    else assert.equal(store.rows()[0].retry, kind);
  });
}
