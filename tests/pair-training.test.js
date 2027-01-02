const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const groups = require('../ui/lib/minimal-pairs.js');
const { fresh, draw, restore } = require('../ui/lib/pair-training.js');
const messages = require('../ui/lib/messages.js');
const key = 'glance.minimalPairs.v1';

function storage() {
  const values = new Map([[key, JSON.stringify({ ...fresh(), question: { group: 0, pair: 0, target: 1 } })]]);
  return { getItem: k => values.get(k), setItem: (k, value) => values.set(k, value) };
}
const card = { word: 'sheep', definition: 'a farm animal', gloss: 'animal', added: 100, due: 2000000000,
  stage: 1, reviews: 0, sightings: [], encounters: 1 };

async function open({ lang, book = [], localStorage = storage(), audio = true, override = {} } = {}) {
  const sent = [], writes = [], timers = new Map();
  const app = await start('index', { ui_lang: lang }, {
    lexicon_list: () => structuredClone(book),
    add_reading_word(data) {
      writes.push(structuredClone(data));
      return { added: true, entry: { ...card, ...data } };
    },
    queue_writing_miss({ marker }) {
      writes.push(structuredClone(marker));
      return { ...marker, due: 150 };
    },
    echo_today: () => ({
      as_of: Math.floor(Date.now() / 1000), next_due: null, ready_count: 1,
      items: [{ word: card.word, interval_days: 1, due: 150 }],
      round: { progress: { today_reviewed: 0, daily_goal: 15, current_streak: 0 },
        cards: [{ ...card, due: 150, preview: { again: 1, hard: 2, good: 3, easy: 4 } }] },
    }),
    ...override,
  }, undefined, undefined, {
    localStorage,
    ...audio && { SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
      speechSynthesis: { speak: u => sent.push(u), cancel() {} } },
    setTimeout(fn, ms) { timers.set(fn, ms); return fn; },
    clearTimeout(fn) { timers.delete(fn); },
  });
  const get = id => app.id('pairs-' + id);
  await app.id('btn-book').click();
  await app.id('lex-pairs').click();
  assert.equal(app.id('view-pairs').hidden, false);
  assert.equal(app.id('view-lexicon').hidden, true);
  const state = () => JSON.parse(localStorage.getItem(key));
  return { ...app, get, state, sent, writes, timers };
}

test('pairs · bank contrasts one phoneme and supplies complete examples', () => {
  const words = new Set();
  for (const { label, pairs } of groups) {
    const sounds = label.split(' · ').map(s => s.slice(1, -1));
    assert.ok(pairs.length >= 2);
    for (const [a, b] of pairs) {
      assert.notEqual(a.ipa, b.ipa);
      assert.equal(a.ipa.replace(sounds[0], sounds[1]), b.ipa);
      for (const term of [a, b]) {
        assert.equal(words.has(term.word), false);
        words.add(term.word);
        assert.ok(messages[term.example][0].toLowerCase().split(/\W+/).includes(term.word));
        assert.equal(messages[term.meaning].length, 3);
      }
    }
  }
  for (const word of ['ship', 'sheep', 'rice', 'lice', 'think', 'sink']) assert.ok(words.has(word));
});

test('pairs · complete coverage, adaptive weighting and no consecutive extra repeats', () => {
  const state = fresh();
  state.stats[0] = { hits: 0, total: 9 };
  state.stats[1] = { hits: 9, total: 9 };
  for (let i = 0; i < groups.length; i++) {
    const q = draw(state, () => 0);
    assert.equal(q.group, i);
    state.history.unshift(q);
    state.count++;
  }
  const counts = groups.map(() => 0);
  for (let i = 0; i < 1000; i++) counts[draw(state, () => i / 1000).group]++;
  assert.ok(counts[0] > counts[1] * 4);
  assert.equal(counts.at(-1), 0);
  assert.throws(() => restore({ ...fresh(), question: { group: -1, pair: 0, target: 0 } }));
});

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test('pairs · ' + (lang || 'default English') + ' · listen, queue target, resume and open review', async () => {
    const localStorage = storage();
    const { get, id, sent, writes, locale, state, keydown, document } = await open({ lang, localStorage });
    assert.equal(locale(), lang ?? 'en');
    assert.equal(id('lex-pairs').textContent, messages.pairsTitle[i]);
    assert.equal(get(0).disabled, true);
    get('play').click();
    assert.equal(sent[0].lang, 'en-US');
    assert.equal(sent[0].text, 'sheep');
    keydown('1');
    assert.equal(state().count, 0);
    sent[0].onend();
    await flush();
    assert.equal(get(1).disabled, false);
    keydown('2', { repeat: true });
    assert.equal(state().count, 0);
    keydown('1');
    keydown('2');
    await flush();
    assert.deepEqual(writes, [
      { word: 'sheep', definition: messages.pairSheep[i], sentence: messages.pairSheepExample[0] },
      { word: 'sheep', added: 100, due: card.due, reviews: 0 },
    ]);
    assert.ok(get('feedback').textContent.includes(messages.pairSheepExample[i]));
    assert.ok(get('status').textContent.includes('sheep'));
    assert.ok(get(1).classList.contains('correct'));
    assert.ok(get(0).classList.contains('missed'));
    assert.ok(get('stats').textContent.includes('0/1'));
    assert.equal(state().count, 1);
    assert.equal(state().history[0].queued, true);
    assert.equal(localStorage.getItem(key).includes('sheep'), false);
    keydown('Escape');
    await flush();
    assert.equal(document.activeElement, id('lex-pairs'));
    const b = await open({ lang, localStorage, book: [card] });
    assert.equal(b.get('meter').value, 1);
    assert.ok(b.get('history').textContent.includes(messages.pairsMiss[i]));
    assert.deepEqual(b.writes, []);
    await b.get('queue').click();
    assert.equal(b.id('rv-title').textContent, messages.queueTitle[i]);
    await b.id('queue-start').click();
    await b.id('rv-show').click();
    assert.equal(b.id('rv-word').textContent, 'sheep');
  });
}

test('pairs · phonetic fallback, fresh rounds and bounded history survive reopening', async () => {
  const localStorage = storage();
  const { get, state, writes } = await open({ localStorage, audio: false });
  assert.equal(get('play').hidden, true);
  assert.match(get('prompt').textContent, /ʃiːp/);
  for (let i = 0; i < 52; i++) {
    const q = state().question;
    get(q.target).click();
    get(q.target).click();
    assert.equal(state().count, (i % 12) + 1);
    if (i === 11) {
      assert.equal(get('next').textContent, messages.collocationAgain[0]);
      assert.ok(get('stats').children.every(row => row.textContent.includes('100%')));
    }
    get('next').click();
  }
  assert.deepEqual(writes, []);
  const again = await open({ localStorage, audio: false });
  assert.equal(again.get('history').children.length, 50);
  assert.equal(again.get('meter').value, 4);
  assert.equal(again.get('prompt').textContent, get('prompt').textContent);
  assert.equal(again.state().stats.reduce((n, s) => n + s.hits, 0), 52);
});

test('pairs · existing word, lost reply, blocked navigation and retry count only once', async () => {
  let reject, attempts = 0;
  const { get, state, writes, keydown, id } = await open({ book: [card], audio: false, override: {
    queue_writing_miss: ({ marker }) => ++attempts === 1 ? new Promise((_, fail) => { reject = fail; })
      : { ...marker, due: 110 },
  } });
  const pending = get(0).click();
  keydown('Escape');
  get('next').click();
  assert.equal(id('view-pairs').hidden, false);
  reject('writingQueueFailed');
  await pending;
  assert.equal(get('retry').hidden, false);
  await get('retry').click();
  assert.deepEqual(writes, []);
  assert.equal(state().history.length, 1);
  assert.equal(state().history[0].queued, true);
  assert.equal(attempts, 2);
});

test('pairs · silent speech, manual fallback and stale callbacks after leaving', async () => {
  const { get, timers, sent, keydown, state } = await open();
  get('play').click();
  const ended = sent[0].onend;
  [...timers].find(([, ms]) => ms === 11000)[0]();
  assert.match(get('prompt').textContent, /ʃiːp/);
  get('mode').click();
  get('play').click();
  get('mode').click();
  assert.equal(sent[1].onend, null);
  get('mode').click();
  get('play').click();
  keydown('Escape');
  await flush();
  ended();
  assert.equal(sent[2].onend, null);
  assert.equal(state().count, 0);
});

test('pairs · damaged storage and protected cards stay untouched', async () => {
  let changes = 0;
  const damaged = await open({ audio: false,
    localStorage: { getItem: k => k === key ? '{' : null, setItem(k) { if (k === key) changes++; } } });
  assert.equal(damaged.get('storage').textContent, messages.shadowUnsaved[0]);
  assert.equal(damaged.get(0).disabled, false);
  assert.equal(changes, 0);
  const { get, writes } = await open({ audio: false, book: [{ ...card, stage: 8 }] });
  await get(0).click();
  assert.deepEqual(writes, []);
  assert.equal(get('status').textContent, messages.pairsChanged[0]);
  assert.equal(get('retry').hidden, true);
  assert.equal(get('queue').hidden, true);
});
