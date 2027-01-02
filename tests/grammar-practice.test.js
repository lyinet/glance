const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');
const { topics, bank, fresh, deal, weakTopics, answer, current, score, restore } = require('../ui/lib/grammar.js');
const key = 'glance.grammar.v1';

function storage() {
  const values = new Map();
  return {
    getItem: k => values.get(k) ?? null,
    setItem(k, value) {
      if (k === key && this.full) throw new Error('full');
      values.set(k, value);
    },
  };
}

async function open({ lang, localStorage = storage(), list = () => [] } = {}) {
  const app = await start('index', { ui_lang: lang }, { lexicon_list: list },
    undefined, undefined, { localStorage });
  await app.id('btn-book').click();
  const entry = app.id('lex-grammar');
  assert.equal(app.id('view-lexicon').hidden, false);
  assert.equal(entry.hidden, false);
  assert.equal(entry.getAttribute('aria-controls'), 'view-grammar');
  await entry.click();
  assert.equal(app.id('view-grammar').hidden, false);
  assert.equal(app.id('view-lexicon').hidden, true);
  const get = name => app.id('grammar-' + name);
  const state = () => JSON.parse(localStorage.getItem(key));
  const question = () => current(state().round);
  const choose = (right = true) => {
    const q = question();
    get('choices').children[right ? q.expected : (q.expected + 1) % 3].click();
  };
  return { ...app, get, state, question, choose };
}

test('grammar · every synthetic sentence has one blank, one answer and three explanations', () => {
  assert.deepEqual(topics, ['grammarTenses', 'grammarPrepositions', 'grammarArticles', 'grammarAgreement']);
  assert.equal(new Set(bank.map(q => q.line)).size, 24);
  const solutions = [
    ['painted', 'are flying', 'found', 'was baking', 'had left', 'stops'],
    ['at', 'on', 'in', 'since', 'for', 'in'],
    ['an', 'a', 'the', 'the', 'an', 'a'],
    ['is', 'has', 'sing', 'are', 'travels', 'checks'],
  ];
  for (const [i, topic] of topics.entries()) {
    const group = bank.filter(q => q.topic === topic);
    assert.deepEqual(group.map(q => q.choices[q.expected]), solutions[i]);
    for (const q of group) {
      const [prompt, ...translations] = messages[q.line];
      assert.equal(prompt.split('___').length, 2);
      assert.ok(translations.every(t => !t.includes('___') && /\p{Script=Han}/u.test(t)));
      assert.equal(new Set(q.choices).size, 3);
      assert.equal(!!q.verb, i === 0 || i === 3);
      assert.ok(messages[q.why][0].length > 40);
      for (const explanation of messages[q.why].slice(1)) assert.match(explanation, /\p{Script=Han}/u);
    }
  }
});

test('grammar · balanced draws, strict 80% threshold and multiple weak topics without repeats', () => {
  const { stats } = fresh();
  assert.equal(deal(stats, true), null);
  stats.grammarTenses = { hits: 4, total: 5 };
  stats.grammarArticles = { hits: 2, total: 3 };
  stats.grammarAgreement = { hits: 0, total: 1 };
  assert.deepEqual(weakTopics(stats), ['grammarArticles', 'grammarAgreement']);
  for (const random of [() => 0, () => 0.5, () => 0.999]) {
    for (const weak of [false, true]) {
      const { ids } = deal(stats, weak, random);
      const selected = weak ? weakTopics(stats) : topics;
      assert.equal(ids.length, 8);
      assert.equal(new Set(ids).size, 8);
      const drawn = ids.map(id => bank.find(q => q.line === id).topic);
      for (const topic of selected) assert.equal(drawn.filter(t => t === topic).length, 8 / selected.length);
    }
  }
});

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test('grammar · ' + (lang || 'default English') + ' · choose, type, review feedback and reopen', async () => {
    const localStorage = storage();
    const { id, get, state, question, locale, keydown, document } = await open({ lang, localStorage });
    assert.equal(locale(), lang ?? 'en');
    assert.equal(id('lex-grammar').textContent, messages.grammarTitle[i]);
    assert.equal(get('weak').disabled, true);
    get('weak').click();
    assert.equal(state().round.weak, false);
    const q = question(), expected = q.choices[q.expected];
    assert.equal(get('topic').textContent, messages[q.topic][i]);
    assert.equal(get('prompt').textContent, messages[q.line][0]);
    assert.equal(get('translation').textContent, '');
    assert.equal(get('explanation').textContent, '');
    const stale = get('choices').children[(q.expected + 1) % 3];
    stale.click();
    stale.click();
    assert.equal(get('feedback').textContent, messages.grammarWrong[i].replace('{answer}', expected));
    assert.equal(get('prompt').textContent, messages[q.line][0].replace('___', expected));
    assert.equal(get('translation').textContent, i ? messages[q.line][i] : '');
    assert.equal(get('explanation').textContent, messages[q.why][0]);
    assert.equal(get('local').textContent, i ? messages[q.why][i] : '');
    assert.ok(get('choices').children[q.expected].classList.contains('correct'));
    assert.ok(get('choices').children[(q.expected + 1) % 3].classList.contains('missed'));
    assert.deepEqual(state().stats[q.topic], { hits: 0, total: 1 });
    assert.ok(get('stats').textContent.includes(messages.grammarWeakLabel[i]));
    assert.match(get('stats').textContent, /0\/1/);
    assert.equal(get('weak').disabled, false);
    keydown('Enter', { repeat: true });
    assert.equal(state().round.feedback, true);
    get('next').click();
    stale.click();
    assert.equal(state().round.feedback, false);
    assert.equal(get('explanation').textContent, '');
    const second = question();
    get('toggle').click();
    const input = get('input');
    assert.equal(document.activeElement, input);
    assert.equal(get('choices').hidden, true);
    assert.equal(get('fill').hidden, false);
    assert.equal(get('toggle').textContent, messages.grammarChoose[i]);
    input.value = '  ';
    get('check').click();
    assert.equal(get('feedback').textContent, messages.grammarEmpty[i]);
    const solution = second.choices[second.expected];
    input.value = '  ' + solution.toUpperCase().replace(' ', '   ') + '  ';
    input.oninput();
    assert.equal(get('feedback').textContent, '');
    const enter = { key: 'Enter', preventDefault() {} };
    input.onkeydown({ ...enter, isComposing: true });
    input.onkeydown({ ...enter, repeat: true });
    assert.equal(state().round.picks.length, 1);
    input.onkeydown(enter);
    get('check').click();
    assert.equal(get('feedback').textContent, messages.grammarRight[i].replace('{answer}', solution));
    assert.equal(get('explanation').textContent, messages[second.why][0]);
    assert.equal(state().round.picks.length, 2);
    assert.deepEqual(state().stats[second.topic], { hits: 1, total: 1 });
    keydown('Escape');
    await flush();
    assert.equal(document.activeElement, id('lex-grammar'));
    assert.equal(id('view-grammar').hidden, true);
    const b = await open({ lang, localStorage });
    assert.equal(b.get('meter').value, 2);
    assert.equal(b.get('feedback').textContent, messages.grammarRight[i].replace('{answer}', solution));
    assert.equal(b.get('next').hidden, false);
    assert.match(b.get('stats').textContent, /100%/);
    b.choose(false);
    assert.equal(b.state().round.picks.length, 2);
  });
}

test('grammar · a typed miss starts a weak-only round, recovers at 80% and saves a single score', async () => {
  const localStorage = storage();
  const a = await open({ localStorage });
  const { topic } = a.question();
  a.get('toggle').click();
  a.get('input').value = 'synthetic unmatched answer';
  a.get('check').click();
  assert.equal(a.state().round.picks[0], -1);
  assert.equal(localStorage.getItem(key).includes('synthetic'), false);
  assert.match(a.get('feedback').textContent, /^Incorrect/);
  a.get('weak').click();
  assert.equal(a.get('weak').getAttribute('aria-pressed'), 'true');
  assert.equal(a.state().round.ids.length, 6);
  assert.deepEqual(a.state().stats[topic], { hits: 0, total: 1 });
  assert.deepEqual(a.state().history, []);
  a.get('toggle').click();
  for (let i = 0; i < 6; i++) {
    assert.equal(a.question().topic, topic);
    a.choose();
    if (i === 3) assert.deepEqual(weakTopics(a.state().stats), []);
    if (i < 5) a.get('next').click();
  }
  assert.match(a.get('progress').textContent, /6\/6 correct \(100%\)/);
  assert.equal(a.state().history.length, 1);
  assert.equal(a.state().history[0].weak, true);
  const b = await open({ localStorage, lang: 'zh-TW' });
  assert.equal(b.get('weak').getAttribute('aria-pressed'), 'true');
  assert.match(b.get('history').textContent, /只練薄弱類別.*6\/6/);
  assert.match(b.get('stats').textContent, /6\/7.*86%.*錯 1 題/);
  assert.equal(b.get('next').textContent, '新一輪綜合練習');
  assert.equal(b.get('local').textContent, messages[b.question().why][2]);
  b.choose();
  b.get('next').click();
  assert.equal(b.state().round.weak, false);
  assert.equal(b.get('weak').disabled, true);
  assert.equal(b.state().history.length, 1);
  assert.equal(b.get('meter').value, 0);
  assert.equal(b.get('meter').max, 8);
});

test('grammar · mixed results and per-topic misses survive switching and a mid-round restart', async () => {
  const localStorage = storage();
  const a = await open({ localStorage });
  for (let i = 0; i < 8; i++) {
    a.choose(i >= 4);
    if (i < 7) a.get('next').click();
  }
  assert.equal(score(a.state().round), 4);
  assert.match(a.get('progress').textContent, /4\/8 correct \(50%\)/);
  assert.equal(a.get('stats').children.length, 4);
  for (const row of a.get('stats').children) assert.match(row.textContent, /1\/2 correct · 50% · 1 missed/);
  a.get('weak').click();
  a.choose();
  a.get('next').click();
  const saved = a.state();
  const b = await open({ localStorage });
  assert.deepEqual(b.state(), saved);
  assert.equal(b.get('prompt').textContent, messages[current(saved.round).line][0]);
  assert.equal(b.get('weak').getAttribute('aria-pressed'), 'true');
  assert.match(b.get('history').textContent, /All topics · 4\/8 correct \(50%\)/);
  b.get('mixed').click();
  assert.equal(b.state().round.weak, false);
  assert.deepEqual(b.state().stats, saved.stats);
  assert.deepEqual(b.state().history, saved.history);
});

test('grammar · fill hints constrain time prepositions and every typed solution works', async () => {
  const localStorage = storage();
  for (let offset = 0; offset < 6; offset += 2) {
    const data = fresh();
    data.round.ids = topics.flatMap(topic => bank.filter(q => q.topic === topic)
      .slice(offset, offset + 2).map(q => q.line));
    localStorage.setItem(key, JSON.stringify(data));
    const a = await open({ localStorage });
    a.get('toggle').click();
    for (let i = 0; i < 8; i++) {
      const q = a.question();
      const hint = a.get('hint').textContent;
      if (q.verb) assert.ok(hint.includes(q.verb));
      if (['grammarApril', 'grammarMonday', 'grammarNoon'].includes(q.line)) {
        assert.match(hint, /at, on or in/);
      }
      a.get('input').value = q.choices[q.expected].toUpperCase().replace(' ', '   ');
      a.get('check').click();
      assert.ok(a.get('feedback').classList.contains('correct'), q.line);
      assert.equal(a.get('explanation').textContent, messages[q.why][0]);
      if (i < 7) a.get('next').click();
    }
    assert.match(a.get('progress').textContent, /8\/8 correct \(100%\)/);
  }
});

test('grammar · History tab returns focus and a rounded rate cannot hide a weak topic', async () => {
  const localStorage = storage();
  const data = fresh();
  data.stats.grammarTenses = { hits: 159, total: 200 };
  localStorage.setItem(key, JSON.stringify(data));
  const app = await start('index', {}, {
    lexicon_list: () => [],
    history_list: () => ({ revision: 1, entries: [] }),
  }, undefined, undefined, { localStorage });
  await app.id('btn-book').click();
  await app.id('tab-history').click();
  await app.id('lex-grammar').click();
  const tenses = app.id('grammar-stats').firstElementChild.textContent;
  assert.ok(tenses.includes('Weak'));
  assert.ok(!tenses.includes('· 80%'));
  assert.equal(app.id('grammar-weak').disabled, false);
  await app.id('grammar-back').click();
  assert.equal(app.id('view-grammar').hidden, true);
  assert.equal(app.id('tab-history').getAttribute('aria-selected'), 'true');
  assert.equal(app.document.activeElement, app.id('lex-grammar'));
});

test('grammar · invalid saved data is never overwritten', async () => {
  const localStorage = storage();
  for (const corrupt of [
    d => { d.stats.grammarArticles.hits = 1; },
    d => { d.round.ids[0] = 'unknown'; },
    d => { d.round.ids[0] = d.round.ids[1]; },
    d => { d.round.picks = [5]; },
    d => { d.round.feedback = true; },
    d => { d.history = [{ hits: 2, total: 1, weak: true, at: 0 }]; },
  ]) {
    const d = fresh();
    corrupt(d);
    assert.throws(() => restore(d));
  }
  localStorage.setItem(key, '{');
  const a = await open({ localStorage });
  assert.equal(a.get('storage').textContent, messages.grammarUnreadable[0]);
  a.get('choices').firstElementChild.click();
  assert.equal(a.get('meter').value, 1);
  assert.equal(localStorage.getItem(key), '{');
});

test('grammar · failed writes can retry without regrading and a failed return unlocks the view', async () => {
  const localStorage = storage();
  let offline = false;
  const a = await open({ localStorage, list() { if (offline) throw new Error('offline'); return []; } });
  localStorage.full = true;
  a.choose();
  assert.equal(a.state().round.picks.length, 0);
  assert.equal(a.get('storage').textContent, messages.grammarUnsaved[0]);
  assert.equal(a.get('retry').hidden, false);
  localStorage.full = false;
  a.get('retry').click();
  assert.equal(a.get('storage').textContent, '');
  assert.equal(a.state().round.picks.length, 1);
  offline = true;
  const leaving = a.get('back').click();
  a.get('next').click();
  await leaving;
  assert.equal(a.get('error').textContent, messages.sentenceReturnFailed[0]);
  assert.equal(a.state().round.feedback, true);
  offline = false;
  await a.get('back').click();
  assert.equal(a.document.activeElement, a.id('lex-grammar'));
});

test('grammar · last 20 completed scores are retained independently of all-time accuracy', () => {
  const data = fresh();
  for (let n = 0; n < 22; n++) {
    data.round = deal(data.stats, false);
    for (let i = 0; i < 8; i++) {
      data.round.feedback = false;
      const q = current(data.round);
      assert.ok(answer(data, i < n % 9 ? q.choices[q.expected] : 'unknown'));
      assert.equal(answer(data, q.choices[q.expected]), false);
    }
  }
  const restored = restore(JSON.parse(JSON.stringify(data)));
  assert.equal(restored.history.length, 20);
  assert.equal(restored.history[0].hits, 3);
  assert.equal(restored.history.at(-1).hits, 2);
  for (const topic of topics) assert.equal(restored.stats[topic].total, 44);
});
