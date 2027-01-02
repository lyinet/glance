// Synthetic entries, a controlled clock, in-memory storage and a fake native queue only.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const { create, question, levelUp, roundLimit } = require('../ui/lib/context-questions.js');
const messages = require('../ui/lib/messages.js');

const entry = (word, gloss, sentence, fields = {}) => ({
  word, gloss, definition: '', added: 12, reviews: 2, due: 300, stage: 2, encounters: 1,
  last_seen: 12, tags: [], archived: false, sightings: sentence ? [{ sentence, ts: 12 }] : [], ...fields,
});
const original = 'The lantern lit our path.';
const lantern = entry('lantern', '灯笼', original, { definition: 'lantern  /test/\n【语境】灯笼\nn. 灯笼' });
const others = [entry('river', 'n. 河流'), entry('shore', 'n. 河岸'), entry('valley', 'n. 山谷')];
const book = [lantern, ...others];
const keepOrder = () => 0.999;

test('context · mask repeated forms, possessives and phrases, skipping misleading recent sightings', () => {
  const targets = [
    entry('cat', '小猫', null, { sightings: [
      { sentence: 'Cats chase a cat’s toy.' }, { sentence: 'A caterpillar on a cat-like toy.' },
    ] }),
    entry('take off', '起飞', 'We took off before they take off.'),
    entry('run', '奔跑', 'They ran and run again.'),
    entry('win', '获胜', 'The wind blew.'),
    entry('red', '红色', 'Red!'),
  ];
  const round = create([...targets, ...others], keepOrder);
  assert.deepEqual(round.map(q => q.masked), ['____ chase a ____ toy.', 'We ____ before they ____.', 'They ____ and ____ again.']);
  assert.equal(round[1].sentence, targets[1].sightings[0].sentence);
});

test('context · dictionary examples and context gloss fallback exclude translations, tips and retired targets', () => {
  const definition = 'carry  /test/\n【語境】搬運\nv. 携带\n\n这是 carry 的译文\n💡 Remember to carry it.\nThey carry boxes.\n他们搬箱子。';
  const round = create([entry('carry', '', 'Nothing here.', { definition }),
    { ...lantern, stage: 8 }, entry('arch', '拱门', 'An arch here.', { archived: true }), ...others], keepOrder);
  assert.equal(round.length, 1);
  assert.equal(round[0].meaning, '搬運');
  assert.equal(round[0].masked, 'They ____ boxes.');
  assert.ok(!round[0].alternatives.includes('拱门'));
  assert.deepEqual(round[0].marker, { word: 'carry', due: 300, reviews: 2, added: 12 });
});

test('context · exactly four distinct Chinese meanings, part of speech before length, then tighter choices', () => {
  const extra = [
    entry('glow', 'v. 发光'), entry('light', '灯笼。'), entry('other', 'n. 纸灯；灯笼'),
    entry('delta', 'n. 三角洲'), entry('stream', '名词：小溪流'), entry('ridge', 'n. 连绵起伏的山脊'),
    entry('water', 'water'), entry('brook', '河 流'), entry('torch', 'lantern 灯'),
  ];
  const [target] = create([lantern, ...extra, ...others], keepOrder);
  assert.deepEqual(target.alternatives, ['河流', '河岸', '山谷', '三角洲', '小溪流']);
  const easy = question(target, levelUp - 1, () => 0);
  const hard = question(target, levelUp, () => 0);
  assert.equal(easy.hard, false);
  assert.ok(easy.choices.includes('三角洲'));
  assert.equal(hard.hard, true);
  assert.equal(hard.choices[hard.expected], '灯笼');
  assert.deepEqual(new Set(hard.choices), new Set(['灯笼', '河流', '河岸', '山谷']));
  assert.deepEqual(create([lantern, entry('lantern', '其他'), entry('lamp', '灯笼！'), entry('tree', 'tree'),
    ...others.slice(1)]), []);
});

test('context · slash-separated Chinese senses cannot make a second choice correct', () => {
  for (const separator of [' / ', '／']) {
    const overlap = entry('lamp', 'n. 提灯' + separator + '灯笼');
    // One overlapping sense leaves only two safe distractors.
    const short = [lantern, overlap, ...others.slice(0, 2)];
    assert.equal(create(short, keepOrder).length, 0, overlap.gloss);
    const [target] = create([...short, others[2]], keepOrder);
    assert.deepEqual(target.alternatives, ['河流', '河岸', '山谷']);
    for (const streak of [0, levelUp]) {
      const { choices, expected } = question(target, streak, keepOrder);
      assert.equal(choices[expected], '灯笼');
      assert.equal(choices.filter(label => label.includes('灯笼')).length, 1);
    }
    const label = '灯笼' + separator + '提灯';
    const [multi] = create([{ ...lantern, gloss: label }, entry('lamp', '提灯'), ...others], keepOrder);
    assert.equal(multi.meaning, label);
    assert.deepEqual(multi.alternatives, ['河流', '河岸', '山谷']);
  }
});

test('context · a round is bounded and each target appears only once', () => {
  const entries = Array.from('abcdefghijklmnop', (letter, i) =>
    entry('term' + letter, '释义' + i, 'We saw term' + letter + ' today.'));
  const round = create([...entries, ...entries]);
  assert.equal(round.length, roundLimit);
  assert.equal(new Set(round.map(item => item.marker.word)).size, roundLimit);
});

test('context · a scarce same-POS distractor is never displaced by a full set of verbs', () => {
  const [target] = create([lantern, others[0], entry('carry', 'vt. 携带'), entry('glow', 'v. 发光'),
    entry('walk', 'vi. 行走'), entry('borrow', 'v. 借用')], keepOrder);
  assert.ok(question(target, 0, () => 0).choices.includes('河流'));
});

const key = 'glance.context-guess.v1';
function memory(seed) {
  const data = new Map([[key, seed]]);
  return {
    getItem: k => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, v),
    rows: () => JSON.parse(data.get(key) ?? '[]'),
  };
}

async function open({ lang, entries = book, store = memory(), handlers = {} } = {}) {
  let now = 100, cards = [];
  const writes = [];
  const app = await start('index', { ui_lang: lang }, {
    lexicon_list: () => structuredClone(entries),
    queue_writing_miss: ({ marker }) => {
      writes.push(structuredClone(marker));
      cards = [{ ...lantern, due: 1, preview: { again: 1, hard: 2, good: 3, easy: 5 } }];
      return { ...marker, due: 1 };
    },
    echo_today: () => ({
      as_of: 100, next_due: null, ready_count: cards.length, items: cards,
      round: { cards, progress: { today_reviewed: 0, daily_goal: 15, current_streak: 0 } },
    }),
    ...handlers,
  }, undefined, undefined, { localStorage: store, performance: { now: () => now } });
  const { id } = app;
  await id('btn-book').click();
  await id('lex-guess').click();
  assert.equal(id('view-guess').hidden, false);
  assert.equal(id('view-lexicon').hidden, true);
  const get = part => id('guess-' + part);
  const choices = () => get('choices').children;
  const choose = (label, right = true) => choices().find(b => (b.textContent === label) === right).click();
  return { ...app, get, store, writes, choices, choose, tick: ms => { now += ms; } };
}

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test('context · ' + (lang || 'default English') + ' · Wordbook to answer, optional queue and review', async () => {
    const { locale, id, get, document, tick, choices, choose, store, writes } = await open({ lang });
    assert.equal(locale(), lang ?? 'en');
    assert.equal(id('lex-guess').textContent, messages.guessTitle[i]);
    assert.equal(get('task').textContent, messages.guessTask[i]);
    assert.equal(get('clue').textContent, 'The ____ lit our path.');
    assert.equal(document.activeElement, get('clue'));
    assert.equal(get('verdict').textContent, '');
    assert.equal(get('add').hidden, true);
    assert.deepEqual(new Set(choices().map(node => node.textContent)), new Set(['灯笼', '河岸', '河流', '山谷']));
    const stale = choices().find(node => node.textContent === '灯笼');
    tick(1250);
    await choose('灯笼', false);
    stale.click();
    assert.equal(get('clue').textContent, original);
    assert.equal(get('verdict').textContent, messages.quizWrong[i].replace('{answer}', 'lantern · 灯笼'));
    assert.ok(get('time').textContent.includes('1.25'));
    assert.equal(get('add').textContent, messages.guessAdd[i]);
    assert.equal(get('add').hidden, false);
    assert.ok(choices().every(node => node.disabled));
    assert.equal(choices().filter(node => node.classList.contains('correct')).length, 1);
    assert.equal(choices().filter(node => node.classList.contains('missed')).length, 1);
    assert.deepEqual(writes, []);
    assert.equal(store.rows().length, 1);
    assert.deepEqual(store.rows()[0], { word: 'lantern', correct: false, ms: 1250, at: store.rows()[0].at });
    await get('add').click();
    await get('add').click();
    assert.deepEqual(writes, [{ word: 'lantern', added: 12, due: 300, reviews: 2 }]);
    assert.equal(get('status').textContent, messages.quizQueued[i].replace('{words}', 'lantern'));
    await get('next').click();
    assert.ok(get('info').textContent.includes('0/1'));
    await get('queue').click();
    assert.equal(id('view-review').hidden, false);
    await id('queue-start').click();
    id('rv-show').click();
    assert.equal(id('rv-word').textContent, 'lantern');
  });
}

test('context · language change preserves timer and choices, streak raises difficulty and a miss resets it', async () => {
  const entries = [...book, entry('boat', '木船')].map((item, i) => ({
    ...item, sightings: [{ sentence: 'Here is the ' + item.word + ' in scene ' + i + '.' }],
  }));
  const { get, choices, choose, tick, store, window, writes, keydown } = await open({ entries });
  const labels = () => choices().map(b => b.textContent);
  let previous;
  for (let i = 0; i < entries.length; i++) {
    const before = labels();
    const clue = get('clue').textContent;
    const target = entries[Number(clue.match(/scene (\d)/)[1])];
    const answer = target.gloss.replace(/^n\. /, '');
    tick(400);
    if (i === 0) {
      window.applyLanguage('zh-TW');
      assert.equal(get('task').textContent, messages.guessTask[2]);
      assert.equal(get('clue').textContent, clue);
      assert.deepEqual(labels(), before);
    }
    if (i === levelUp) assert.equal(get('level').textContent, messages.guessHard[2]);
    else assert.ok(get('level').textContent.includes(target.word[0].toUpperCase()));
    previous?.click();
    assert.equal(store.rows().length, i);
    previous = choices()[0];
    tick(600);
    await choose(answer, i !== levelUp);
    assert.equal(get('add').hidden, i !== levelUp);
    assert.equal(store.rows()[0].ms, 1000);
    assert.equal(store.rows()[0].correct, i !== levelUp);
    assert.equal(keydown('Enter', { repeat: true }), true);
    assert.equal(get('clue').textContent, target.sightings[0].sentence);
    tick(8000);
    await get('next').click();
  }
  assert.equal(get('again').hidden, false);
  assert.match(get('info').textContent, /4\/5.*80%.*5\.00/);
  assert.match(get('accuracy').textContent, /80%.*4\/5/);
  assert.deepEqual(writes, []);
  await get('again').click();
  assert.equal(get('card').hidden, false);
  assert.equal(get('verdict').textContent, '');
});

test('context · rolling accuracy survives unfinished rounds and restart, Escape restores focus', async () => {
  const rows = Array.from({ length: 50 }, (_, i) => ({ word: 'sample', at: i + 1, correct: false, ms: 32 }));
  const store = memory(JSON.stringify([null, { ...rows[0], ms: -1 }, ...rows]));
  const { get, keydown, id, document, choose } = await open({ store });
  assert.equal(get('history').children.length, 50);
  await choose('灯笼');
  assert.equal(store.rows().length, 50);
  assert.equal(store.rows().at(-1).at, 49);
  assert.equal(get('accuracy').textContent, 'Recent accuracy · 2% (1/50)');
  keydown('Escape');
  await flush();
  assert.equal(document.activeElement, id('lex-guess'));
  assert.equal(id('view-guess').hidden, true);
  assert.equal(get('history').textContent, '');
  const again = await open({ store, lang: 'zh-CN' });
  assert.match(again.get('accuracy').textContent, /2%.*1\/50/);
  assert.match(again.get('history').children[0].textContent, /lantern · 答对/);
  assert.equal(again.get('verdict').textContent, '');
});

test('context · too few distinct meanings offers no bogus choices and keeps Back usable after a failed read', async () => {
  let loads = 0;
  const { get, choices, id, document } = await open({ handlers: {
    lexicon_list() {
      if (++loads === 2) throw new Error();
      return [...book.slice(0, 3), entry('bank', '河岸。')];
    },
  } });
  assert.equal(get('info').textContent, messages.guessEmpty[0]);
  assert.equal(get('card').hidden, true);
  assert.equal(choices().length, 0);
  await get('back').click();
  assert.equal(get('status').textContent, messages.sentenceReturnFailed[0]);
  assert.equal(get('back').disabled, false);
  await get('back').click();
  assert.equal(document.activeElement, id('lex-guess'));
});

test('context · invalid or unwritable storage never blocks practice or overwrites unreadable history', async () => {
  const invalid = memory('{');
  const app = await open({ store: invalid });
  await app.choose('灯笼');
  assert.equal(app.get('storage').textContent, messages.guessReadFailed[0]);
  assert.equal(invalid.getItem(key), '{');
  const store = memory();
  store.setItem = k => { if (k === key) throw new Error(); };
  const { get, choose, writes } = await open({ store });
  await choose('灯笼', false);
  assert.equal(get('storage').textContent, messages.guessSaveFailed[0]);
  assert.equal(get('history').children.length, 1);
  await get('add').click();
  assert.equal(writes.length, 1);
});

test('context · pending enqueue locks navigation, invalid receipt can retry and stale targets cannot be queued', async () => {
  let finish, calls = 0;
  const { get, choose, keydown, id, store } = await open({ handlers: {
    queue_writing_miss: ({ marker }) => {
      if (++calls === 1) return new Promise(resolve => { finish = () => resolve({ ...marker, due: 400 }); });
      throw 'writingChanged';
    },
  } });
  await choose('灯笼', false);
  const pending = get('add').click();
  await get('add').click();
  await get('next').click();
  keydown('Escape');
  assert.equal(id('view-guess').hidden, false);
  assert.equal(calls, 1);
  assert.equal(get('back').disabled, true);
  finish();
  await pending;
  assert.equal(get('status').textContent, messages.quizFailed[0]);
  assert.equal(get('add').textContent, messages.quizRetry[0]);
  await get('add').click();
  assert.equal(get('status').textContent, messages.guessChanged[0]);
  assert.equal(get('add').hidden, true);
  assert.equal(get('queue').hidden, true);
  assert.equal(store.rows().length, 1);
});

test('context · late queue receipt cannot reveal or modify a reopened exercise', async () => {
  let finish;
  const { id, get, choose, store } = await open({ handlers: {
    queue_writing_miss: ({ marker }) => new Promise(resolve => { finish = () => resolve({ ...marker, due: 1 }); }),
  } });
  await choose('灯笼', false);
  const pending = get('add').click();
  await id('btn-settings').click();
  await id('btn-book').click();
  await id('lex-guess').click();
  finish();
  await pending;
  assert.equal(get('status').textContent, '');
  assert.equal(get('queue').hidden, true);
  assert.equal(get('clue').textContent, 'The ____ lit our path.');
  assert.equal(store.rows().length, 1);
});
