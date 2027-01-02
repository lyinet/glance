const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const model = require('../ui/lib/timed-reading.js');
const messages = require('../ui/lib/messages.js');
const key = 'glance.timedReading.v1';
const bus = model.prepare(model.passages[0]);

function storage() {
  const values = new Map();
  return { getItem: k => values.get(k), setItem: (k, value) => values.set(k, value) };
}

async function open({ lang, localStorage = storage(), book = [], override = {}, offset = 0 } = {}) {
  const writes = [], timers = new Map();
  let now = 0;
  const app = await start('index', { ui_lang: lang }, {
    lexicon_list: () => structuredClone(book),
    add_reading_word(data) {
      writes.push(structuredClone(data));
      return { added: true, entry: { ...data } };
    },
    ...override,
  }, undefined, undefined, {
    localStorage, performance: { now: () => now },
    Date: class extends Date { static now() { return 1800000000000 + offset + now; } },
    setTimeout(fn, delay) { timers.set(fn, delay); return fn; },
    clearTimeout(fn) { timers.delete(fn); },
  });
  const get = id => app.id('timed-' + id);
  await app.id('btn-book').click();
  await app.id('lex-timed').click();
  assert.equal(app.id('view-timed').hidden, false);
  assert.equal(app.id('view-lexicon').hidden, true);
  const state = () => JSON.parse(localStorage.getItem(key));
  const startPassage = (index = 0) => get('list').children[index].click();
  const elapse = ms => { now += ms; };
  const read = ms => { elapse(ms); get('read').click(); };
  const timer = () => [...timers].find(([, ms]) => ms === 250)?.[0];
  const tick = ms => {
    const fn = timer();
    assert.ok(fn);
    timers.delete(fn);
    elapse(ms);
    fn();
  };
  const quiz = (correct = 3, story = bus) => {
    assert.equal(get('quiz').hidden, false);
    for (const [i, q] of story.questions.entries()) {
      assert.equal(get('question').textContent, messages[q.prompt][['en', 'zh-CN', 'zh-TW'].indexOf(app.locale())]);
      const options = get('choices').children;
      if (i === 2) {
        const locale = ['en', 'zh-CN', 'zh-TW'].indexOf(app.locale());
        assert.deepEqual(options.map(button => button.textContent), [messages.timedTrue[locale], messages.timedFalse[locale]]);
      }
      options[i < correct ? q.answer : (q.answer + 1) % options.length].click();
      options[q.answer].click();
      assert.ok(get('choices').children[q.answer].classList.contains('correct'));
      assert.ok(get('choices').children.every(button => button.disabled));
      get('next').click();
      options[0].click();
    }
    assert.equal(get('result').hidden, false);
  };
  return { ...app, get, startPassage, tick, timer, read, elapse, quiz, state, writes };
}

test('timed · graded material, distinct options, tokenizer and exact word contexts', () => {
  assert.deepEqual(model.passages.map(p => p.level), ['A2', 'A2', 'B1', 'B1', 'B2', 'B2']);
  assert.equal(new Set(model.passages.map(p => p.id)).size, 6);
  for (const passage of model.passages) {
    const story = model.prepare(passage);
    assert.ok(story.words / story.goal * 60 < story.seconds);
    assert.equal(story.words, story.paragraphs.join(' ').split(/\s+/).length);
    assert.deepEqual(story.questions.map(q => q.options.length), [3, 3, 2]);
    for (const { options, answer } of story.questions) {
      assert.ok(options[answer]);
      for (let i = 0; i < 3; i++) assert.equal(new Set(options.map(k => messages[k][i])).size, options.length);
    }
    for (const { word, sentence } of story.terms) {
      assert.ok(story.paragraphs.some(text => text.includes(sentence)));
      assert.ok(sentence.toLowerCase().split(/\W+/).includes(word));
      assert.ok(sentence.length <= 220);
    }
  }
});

test('timed · exact deadline, completion, comprehension and capped speed bonus', () => {
  assert.deepEqual(model.advance(bus, 2, 49999), { parts: 3, elapsed: 49999, done: true });
  assert.deepEqual(model.advance(bus, 2, 50000), { parts: 2, elapsed: 50000, done: true });
  const score = (elapsed, parts = 3, correct = 3) => model.result({ id: bus.id, elapsed, parts, correct });
  assert.equal(score(30000).wpm, 126);
  assert.equal(score(42000).score, 97);
  assert.equal(score(30000).score, 100);
  assert.equal(score(30000, 3, 2).score, 67);
  assert.equal(score(30000, 3, 0).score, 0);
  assert.equal(score(50000, 1).score, 26);
  assert.equal(score(50000, 0).score, 0);
  assert.equal(model.speed(0, 0), 0);
});

test('timed · best scores survive history eviction and malformed records are rejected', () => {
  const data = { history: [], best: {} };
  const first = { id: bus.id, at: 10, elapsed: 30000, parts: 3, correct: 3 };
  model.record(data, first);
  for (let i = 0; i < 51; i++) model.record(data, { ...first, correct: 2, at: 20 + i });
  assert.equal(data.history.length, 50);
  assert.equal(data.history.at(-1).at, 21);
  assert.deepEqual(model.restore(structuredClone(data)).best.bus, first);
  for (const patch of [{ at: -5 }, { parts: 6 }, { id: 'missing' }, { elapsed: bus.ms }, { correct: 9 }]) {
    assert.throws(() => model.restore({ history: [{ ...first, ...patch }], best: {} }));
  }
});

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test('timed · ' + (lang || 'default English') + ' · read, answer, save and improve', async () => {
    const localStorage = storage();
    const a = await open({ lang, localStorage });
    const { get, id, read, quiz, writes, state } = a;
    assert.equal(a.locale(), lang ?? 'en');
    assert.equal(id('lex-timed').textContent, messages.timedTitle[i]);
    assert.equal(get('list').children.length, 6);
    assert.ok(get('list').textContent.includes(messages.timedBusTitle[i]));
    a.startPassage();
    assert.equal(get('text').textContent, bus.paragraphs[0]);
    assert.equal(get('meter').value, 50000);
    read(10000);
    assert.match(get('rate').textContent, /126 .*21\/63/);
    a.tick(5000);
    assert.match(get('remaining').textContent, /35/);
    assert.match(get('rate').textContent, /84 /);
    read(5000);
    read(10000);
    assert.equal(get('reading').hidden, true);
    assert.equal(get('text').textContent, '');
    assert.equal(a.timer(), undefined);
    a.elapse(90000);
    quiz(2);
    assert.match(get('summary').textContent, /67\/100 .*126 .*2\/3.*67%/);
    assert.equal(state().best.bus.elapsed, 30000);
    assert.equal(state().history.length, 1);
    assert.equal(get('history').children[0].lastElementChild.value, 67);
    assert.ok(get('review').textContent.includes(messages.timedBusP1[i]));
    await get('all').click();
    assert.equal(writes.length, 3);
    assert.deepEqual(writes[0], { word: 'loaf', definition: messages.timedBusWord1[i],
      sentence: 'She ran to the bus stop with a warm loaf of bread in her bag.' });
    assert.equal(get('all').hidden, true);
    await get('all').click();
    assert.equal(writes.length, 3);
    assert.equal(localStorage.getItem(key).includes('bread'), false);
    a.keydown('Escape');
    await flush();
    assert.equal(a.document.activeElement, id('lex-timed'));
    const b = await open({ lang, localStorage });
    assert.match(b.get('list').children[0].textContent, /67\/100/);
    b.startPassage();
    for (let j = 0; j < 3; j++) b.read(12000);
    b.quiz();
    assert.equal(b.state().history.length, 2);
    assert.match(b.get('change').textContent, /\+33/);
    assert.match(b.get('best').textContent, /100\/100/);
    b.get('again').click();
    b.tick(bus.ms);
    b.quiz(0);
    assert.match(b.get('best').textContent, /100\/100/);
    assert.match(b.get('change').textContent, /-100/);
    assert.equal(b.state().history.length, 3);
  });
}

test('timed · late clicks and stale timers cannot credit unread paragraphs or affect a new session', async () => {
  const { startPassage, get, read, timer, tick, quiz, state, keydown, id } = await open();
  startPassage();
  const stale = timer();
  get('pick').click();
  assert.equal(timer(), undefined);
  startPassage();
  read(15000);
  read(35000);
  assert.equal(get('quiz').hidden, false);
  assert.match(get('pace').textContent, /Time’s up .*25 wpm .*21\/63/);
  get('read').click();
  quiz();
  assert.equal(state().history[0].parts, 1);
  assert.equal(state().history[0].elapsed, 50000);
  get('pick').click();
  startPassage(5);
  stale();
  assert.equal(get('reading').hidden, false);
  tick(63000);
  assert.equal(get('text').textContent, '');
  quiz(3, model.passages[5]);
  assert.match(get('summary').textContent, /Score 0\/100 · 0 wpm/);
  assert.equal(state().history[0].elapsed, 60000);
  get('again').click();
  keydown('Escape');
  await flush();
  assert.equal(id('view-timed').hidden, true);
  assert.equal(timer(), undefined);
  assert.equal(state().history.length, 2);
});

test('timed · skip known words, block duplicate saves and retry only the failed word', async () => {
  const writes = [];
  let answer;
  const book = [{ word: 'queue', added: 25, due: 60, reviews: 0, definition: 'line', stage: 2, sightings: [] }];
  const { get, startPassage, read, quiz, keydown, id } = await open({ book, override: {
    add_reading_word({ word }) {
      writes.push(word);
      if (writes.length === 1) return new Promise(resolve => { answer = resolve; });
      if (writes.length === 2) return { added: true, entry: { word: 'mismatch' } };
      return { added: false, entry: { word } };
    },
  } });
  startPassage();
  for (let i = 0; i < 3; i++) read(10000);
  quiz();
  const pending = get('all').click();
  get('all').click();
  keydown('Escape');
  assert.equal(id('view-timed').hidden, false);
  assert.deepEqual(writes, ['loaf']);
  answer({ added: true, entry: { word: 'loaf' } });
  await pending;
  assert.match(get('status').textContent, /shared/);
  assert.match(get('all').textContent, /\(1\)/);
  await get('words').children[2].lastElementChild.click();
  assert.deepEqual(writes, ['loaf', 'shared', 'shared']);
  assert.equal(get('all').hidden, true);
  assert.equal(get('status').textContent, '');
});

test('timed · malformed storage remains intact and failed returns unlock the menu', async () => {
  let mutations = 0, requests = 0;
  const { startPassage, tick, quiz, get } = await open({
    localStorage: { getItem: k => k === key ? '[]' : null, setItem(k) { if (k === key) mutations++; } },
    override: { lexicon_list() { if (requests++) throw 'offline'; return []; } },
  });
  assert.equal(get('storage').textContent, messages.roleReadFailed[0]);
  startPassage();
  tick(50000);
  quiz();
  assert.equal(mutations, 0);
  await get('back').click();
  assert.equal(get('status').textContent, messages.sentenceReturnFailed[0]);
  assert.equal(get('again').disabled, false);
});

test('timed · reading and quiz checkpoints survive a new page, locale change and feedback reload', async () => {
  const localStorage = storage();
  const a = await open({ localStorage });
  a.startPassage();
  a.read(9000);
  await a.get('back').click();
  assert.equal(a.timer(), undefined);
  const b = await open({ localStorage, lang: 'zh-CN', offset: 15000 });
  assert.match(b.get('list').firstElementChild.textContent, /继续阅读 · 第 2 段/);
  b.startPassage();
  assert.equal(b.get('text').textContent, bus.paragraphs[1]);
  assert.equal(b.get('meter').value, 35000);
  assert.match(b.get('rate').textContent, /84 词/);
  b.read(8000);
  b.read(7000);
  b.get('choices').children[1].click();
  b.get('next').click();
  b.get('choices').children[0].click();
  assert.equal(b.state().history.length, 0);
  await b.get('back').click();
  const c = await open({ localStorage, lang: 'zh-TW', offset: 90000 });
  assert.match(c.get('list').firstElementChild.textContent, /繼續答題 · 第 2 題/);
  c.startPassage();
  assert.equal(c.get('reading').hidden, true);
  assert.equal(c.timer(), undefined);
  assert.match(c.get('pace').textContent, /126 詞/);
  assert.ok(c.get('choices').children[0].classList.contains('missed'));
  assert.equal(c.get('question').textContent, messages.timedBusQ2[2]);
  c.get('choices').children[2].click();
  c.get('next').click();
  assert.equal(c.get('choices').children.length, 2);
  assert.equal(c.get('question').textContent, messages.timedBusQ3[2]);
  c.get('choices').children[0].click();
  assert.deepEqual(c.state().progress, {});
  assert.equal(c.state().history.length, 1);
  assert.equal(c.state().history[0].correct, 2);
  assert.equal(c.state().history[0].elapsed, 30000);
  // Leaving on the final feedback still allows a later visit to the results and vocabulary.
  await c.get('back').click();
  const d = await open({ localStorage, offset: 100000 });
  d.get('history').firstElementChild.firstElementChild.click();
  assert.equal(d.get('result').hidden, false);
  assert.match(d.get('summary').textContent, /67\/100/);
  await d.get('words').firstElementChild.lastElementChild.click();
  assert.equal(d.writes[0].word, 'loaf');
  assert.equal(d.state().history.length, 1);
  assert.deepEqual(d.state().progress, {});
});

test('timed · independent drafts, expiry while away, explicit restart and false verdict', async () => {
  const localStorage = storage();
  const a = await open({ localStorage });
  a.startPassage();
  a.read(10000);
  a.get('pick').click();
  a.startPassage(1);
  a.read(9000);
  await a.get('back').click();
  const b = await open({ localStorage, offset: 50000 });
  assert.deepEqual(Object.keys(b.state().progress), ['bus', 'garden']);
  b.startPassage();
  assert.equal(b.get('text').textContent, '');
  assert.match(b.get('pace').textContent, /Time’s up .*21\/63/);
  b.get('restart').click();
  assert.equal(b.get('text').textContent, bus.paragraphs[0]);
  assert.equal(b.get('meter').value, 50000);
  assert.equal(b.state().history.length, 0);
  b.get('pick').click();
  b.startPassage(1);
  assert.equal(b.get('meter').value, 10000);
  b.read(3000);
  b.read(4000);
  const garden = model.passages[1];
  assert.equal(garden.questions[2].answer, 1);
  b.quiz(3, garden);
  assert.equal(b.state().history[0].correct, 3);
  assert.deepEqual(Object.keys(b.state().progress), ['bus']);
});

test('timed · corrupt drafts are rejected and missing best scores are rebuilt from history', () => {
  const row = { id: bus.id, at: 123, elapsed: 30000, parts: 3, correct: 2 };
  const saved = { startedAt: 123, elapsed: null, parts: 1, picks: [], feedback: false };
  const restore = draft => model.restore({ history: [row], best: {}, progress: { bus: draft } });
  assert.equal(restore(saved).best.bus.correct, 2);
  for (const change of [{ startedAt: -1 }, { parts: 3 }, { picks: [1] }, { feedback: true },
    { elapsed: 100 }, { elapsed: 50000, picks: [3] }, { elapsed: 50000, picks: [1, 1, 1] }]) {
    assert.throws(() => restore({ ...saved, ...change }));
  }
});

test('timed · clock rollback cannot refund reading time or inflate the final speed', async () => {
  const localStorage = storage();
  const a = await open({ localStorage });
  a.startPassage();
  a.read(20000);
  a.tick(5000); // Five seconds spent reading the second paragraph, still unconfirmed.
  assert.equal(a.get('meter').value, 25000);
  await a.get('back').click();

  // The wall clock was corrected to one minute before the original start.
  const b = await open({ localStorage, offset: -60000 });
  b.startPassage();
  assert.equal(b.get('meter').value, 25000);
  assert.equal(b.get('rate').textContent, '50 wpm · 21/63 words read');
  assert.equal(b.get('text').textContent, bus.paragraphs[1]);
  await b.get('back').click();

  // Elapsed time must keep increasing from the corrected clock on another reopen.
  const c = await open({ localStorage, offset: -55000 });
  c.startPassage();
  assert.equal(c.get('meter').value, 20000);
  c.read(7000);
  c.read(8000);
  c.quiz();
  assert.equal(c.state().history[0].elapsed, 45000);
  assert.match(c.get('summary').textContent, /95\/100 · 84 wpm/);
});

test('timed · clock rollback after returning to the passage list cannot revive an expired draft', async () => {
  const localStorage = storage();
  const a = await open({ localStorage });
  a.startPassage();
  a.read(10000);
  a.elapse(40000); // The deadline has passed but the next timer callback has not run.
  a.get('pick').click();
  const b = await open({ localStorage, offset: 40000 });
  b.startPassage();
  assert.equal(b.get('quiz').hidden, false);
  assert.match(b.get('pace').textContent, /Time’s up · 25 wpm · 21\/63/);
  assert.equal(b.timer(), undefined);
  assert.equal(b.state().history.length, 0);
  b.get('restart').click();
  assert.equal(b.get('meter').value, 50000);
  assert.equal(b.get('text').textContent, bus.paragraphs[0]);
});

test('timed · clock rollback keeps pagehide time and accepts drafts from before the fix', async () => {
  const localStorage = storage();
  const saved = { startedAt: 1800000000000, parts: 1, elapsed: null, picks: [], feedback: false };
  const legacy = { history: [], best: {}, progress: { bus: saved } };
  localStorage.setItem(key, JSON.stringify(legacy));
  const a = await open({ localStorage, offset: 15000 });
  a.startPassage();
  assert.equal(a.get('meter').value, 35000);
  a.elapse(4000);
  a.window.dispatchEvent({ type: 'pagehide' });
  const b = await open({ localStorage, offset: 16000 });
  b.startPassage();
  assert.equal(b.get('meter').value, 31000);
  assert.equal(b.get('text').textContent, bus.paragraphs[1]);
  b.tick(31000);
  assert.equal(b.get('quiz').hidden, false);
  assert.equal(b.state().progress.bus.parts, 1);
  for (const spent of [-1, 1.5, '100', bus.ms + 1]) {
    assert.throws(() => model.restore({ ...legacy, progress: { bus: { ...saved, spent } } }));
  }
});
