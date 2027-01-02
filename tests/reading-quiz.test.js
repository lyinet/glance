// Only synthetic passages, a WebView in memory, and explicit command doubles.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./ui-harness.js');
const { create } = require('../ui/lib/reader-article.js');
const quiz = require('../ui/lib/reading-quiz.js');
const messages = require('../ui/lib/messages.js');

const light = 'a portable light';
const first = 'Two lanterns lit the path.';
const second = 'Maya crossed the frozen bridge.';
const third = 'The boat carried a compass.';
const story = [first, second, third].join(' ');
const entry = (word, gloss) => ({
  word, gloss, definition: word + '\nn. ' + gloss, stage: 1, reviews: 3, added: 10, due: 300,
  last_seen: 10, encounters: 1, tags: [], sightings: [], archived: false,
});
const lantern = entry('lantern', light);
const memory = () => {
  const map = new Map();
  return {
    getItem: name => map.get(name) ?? null, setItem: (name, value) => map.set(name, value),
    removeItem: name => map.delete(name), saved: () => JSON.parse(map.get('glance.reader.v1')),
  };
};
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

test('reading quiz · original sentences, inflections, neighbours and word-specific meanings only', () => {
  const list = [lantern, entry('bridge', 'a structure over water'), entry('compass', 'a navigation tool'),
    entry('saturn', 'a planet'), { ...entry('boat', 'watercraft'), stage: 8 },
    { ...entry('frozen', 'icy'), archived: true }];
  const questions = quiz.create(create(story, list), [['saturn', 'a planet'], ['boat', 'boat']]);
  assert.equal(questions.length, 3);
  assert.deepEqual(questions.map(q => q.word).sort(), ['bridge', 'compass', 'lantern']);
  const originals = [first, second, third];
  for (const q of questions) {
    const i = originals.indexOf(q.sentence);
    assert.ok(i >= 0);
    assert.equal(q.word, list[i].word);
    assert.equal(q.miss.sentence, q.sentence);
    assert.equal(q.miss.marker.word, q.word);
    assert.equal(new Set(q.choices).size, q.choices.length);
    assert.ok(q.choices.length >= 2 && q.choices.length <= 3);
    if (q.kind === 'meaning') {
      assert.equal(q.choices[q.expected], list[i].gloss);
      assert.ok(q.choices.every(c => list.slice(0, 3).some(e => e.gloss === c)));
      assert.equal(q.sentence, q.clue);
    } else {
      assert.ok(['before', 'after'].includes(q.kind));
      assert.equal(q.clue, originals[i + (q.kind === 'after' ? -1 : 1)]);
      assert.equal(q.choices[q.expected], q.sentence);
      assert.ok(q.choices.every(c => originals.includes(c) && c !== q.clue));
    }
  }
  assert.equal(questions[1].kind, 'meaning');
});

test('reading quiz · short articles use exact halves and never ask an ambiguous shared opening', () => {
  const text = 'Maya packed a lantern. Otis packed a compass.';
  const [detail, meaning] = quiz.create(create(text, [lantern]));
  assert.equal(detail.kind, 'ending');
  assert.equal(detail.clue, 'Maya packed');
  assert.equal(detail.clue + ' ' + detail.choices[detail.expected], detail.sentence);
  assert.ok(detail.choices.every(c => text.includes(c)));
  assert.equal(meaning.kind, 'word');
  assert.equal(meaning.choices[meaning.expected], 'lantern');
  assert.ok(meaning.choices.every(c => meaning.sentence.includes(c)));
  const repeated = text.replace('Otis', 'Maya');
  assert.deepEqual(quiz.create(create(repeated, [lantern])).map(q => q.kind), ['word']);
  assert.deepEqual(quiz.create(create('Lantern.', [lantern])), []);
  assert.deepEqual(quiz.create(create(story, [])), []);
});

test('reading quiz · duplicate glosses, long contexts and corrupt saved hints cannot fabricate options', () => {
  const synonyms = create('We start now and begin work.', [entry('start', 'to commence'), entry('begin', ' To commence ')]);
  assert.deepEqual(quiz.create(synonyms), []);
  const long = '🌕'.repeat(250) + ' A lantern shines far away ' + '🌕'.repeat(250);
  const [q] = quiz.create(create(long, [lantern]));
  assert.ok(long.includes(q.sentence) && q.sentence.includes('lantern'));
  assert.equal(Array.from(q.sentence).length, 220);
  assert.ok(q.sentence.isWellFormed());
  const a = create(first, [], { looked: ['lit'], meanings: [null, ['lit', 42], ['lanterns', light]] });
  assert.deepEqual(quiz.create(a), []);
});

async function open({ lang, list = [lantern], text = story, store = memory(), handlers = {} } = {}) {
  const writes = [], lookups = [], packs = [];
  let queued;
  const app = await start('index', { ui_lang: lang }, {
    lexicon_list: () => structuredClone(list),
    reading_lookup: ({ word }) => { lookups.push(word); return word + '\nn. ' + light; },
    reading_quiz_glosses: ({ words }) => { packs.push([...words]); return []; },
    queue_reading_miss: ({ miss }) => {
      writes.push(structuredClone(miss));
      queued = { ...entry(miss.word, miss.meaning), due: 1, reading_quiz: true,
        sightings: [{ sentence: miss.sentence, ts: 1, app: 'Glance' }] };
      return { added: !miss.marker, entry: queued };
    },
    echo_today: () => ({
      as_of: 100, next_due: null, ready_count: 1,
      items: [{ word: queued.word, reading_quiz: true, due: 1, interval_days: 1 }],
      round: { cards: [queued], progress: { today_reviewed: 0, daily_goal: 15, current_streak: 0 } },
    }),
    ...handlers,
  }, undefined, undefined, { localStorage: store });
  const { id } = app;
  await id('btn-book').click();
  await id('lex-reader').click();
  if (text) {
    id('reader-input').value = text;
    await id('reader-start').click();
  }
  const choices = () => id('quiz-choices').children;
  const choose = (answer, right = true) => {
    const button = choices().find(n => (n.textContent === answer) === right);
    assert.ok(button, answer);
    return button.click();
  };
  return { ...app, writes, lookups, packs, store, choices, choose };
}

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test('reading quiz · ' + (lang || 'default English') + ' · article to evidence, score and marked review queue', async () => {
    const { id, choose, writes, choices, locale, lookups, document } = await open({ lang });
    assert.equal(locale(), lang || 'en');
    assert.equal(id('reader-quiz').textContent, messages.quizTitle[i]);
    await id('reader-quiz').click();
    assert.equal(id('reader-page').hidden, true);
    assert.equal(id('quiz-task').textContent, messages.quizBefore[i]);
    assert.equal(id('quiz-clue').textContent, second);
    assert.equal(document.activeElement, id('quiz-task'));
    assert.equal(id('quiz-source').textContent, '');
    await choose(first, false);
    assert.deepEqual(writes, [{ word: 'lantern', sentence: first, meaning: light,
      marker: { word: 'lantern', added: 10, reviews: 3, due: 300 } }]);
    assert.equal(id('quiz-source').textContent, first);
    assert.ok(id('quiz-explain').textContent.includes(light));
    assert.ok(id('quiz-result').textContent.includes(first));
    assert.equal(id('quiz-status').textContent, messages.quizQueued[i].replace('{words}', 'lantern'));
    assert.ok(choices().every(n => n.disabled));
    await id('quiz-next').click();
    assert.equal(id('quiz-task').textContent, messages.quizWord[i].replace('{meaning}', light));
    assert.equal(id('quiz-source').textContent, '');
    await choose('lanterns');
    assert.equal(id('quiz-result').textContent, messages.quizCorrect[i].replace('{answer}', 'lanterns'));
    assert.equal(id('quiz-source').textContent, first);
    assert.equal(writes.length, 1);
    await id('quiz-next').click();
    assert.ok(id('quiz-info').textContent.includes(messages.quizScore[i].replace('{total}', 2).replace('{correct}', 1)));
    assert.deepEqual(lookups, []);
    await id('quiz-queue').click();
    assert.equal(id('view-review').hidden, false);
    assert.equal(id('queue-rows').querySelector('small').textContent, messages.quizTitle[i]);
    await id('queue-start').click();
    assert.equal(id('rv-quiz').hidden, false);
    assert.equal(id('rv-quiz').textContent, messages.quizTitle[i]);
  });
}

test('reading quiz · a lookup survives reopening, correct answers do not collect, a fresh miss does', async () => {
  const text = 'A lantern glows.';
  const initial = await open({ list: [], text });
  await initial.id('reader-text').children[1].click();
  assert.deepEqual(initial.lookups, ['lantern']);
  const { id, choose, store, packs, writes, lookups, keydown } = await open({ list: [], store: initial.store, text: '' });
  await id('reader-quiz').click();
  assert.equal(id('quiz-task').textContent, messages.quizWord[0].replace('{meaning}', light));
  await choose('lantern');
  assert.deepEqual(writes, []);
  assert.deepEqual(store.saved().added, []);
  keydown('Escape');
  assert.equal(id('reader-page').hidden, false);
  await id('reader-quiz').click();
  await choose('lantern', false);
  assert.deepEqual(writes, [{ word: 'lantern', sentence: text, meaning: light, marker: null }]);
  assert.deepEqual(store.saved().added, ['lantern']);
  assert.equal(store.saved().index, 1);
  assert.ok(packs.every(words => !words.includes('lantern')));
  assert.deepEqual(lookups, []);
  await id('quiz-return').click();
  assert.ok(id('reader-text').children[1].classList.contains('learning'));
  assert.equal(id('quiz-source').textContent, '');
});

test('reading quiz · no local hits, late results and replacing the article isolate the sessions', async () => {
  const wait = deferred();
  let calls = 0;
  const { id, lookups, writes } = await open({ list: [], handlers: {
    reading_quiz_glosses: () => calls++ === 0 ? wait.promise : [],
  } });
  const loading = id('reader-quiz').click();
  await id('quiz-return').click();
  await id('reader-new').click();
  id('reader-input').value = 'Birds fly south.';
  await id('reader-start').click();
  await id('reader-quiz').click();
  wait.resolve([['lanterns', light]]);
  await loading;
  assert.equal(id('quiz-info').textContent, messages.quizEmpty[0]);
  assert.equal(id('quiz-card').hidden, true);
  assert.deepEqual(lookups, []);
  assert.deepEqual(writes, []);
});

test('reading quiz · pending or failed saves never report success or permit an answer change', async () => {
  const wait = deferred(), calls = [];
  const { id, choices } = await open({ list: [], text: 'A lantern glows.', handlers: {
    reading_quiz_glosses: () => [['lantern', 'lantern\nn. ' + light]],
    queue_reading_miss: ({ miss }) => {
      calls.push(structuredClone(miss));
      if (calls.length === 1) return wait.promise;
      return { entry: { ...lantern, reading_quiz: true }, added: true };
    },
  } });
  await id('reader-quiz').click();
  const stale = choices().find(n => n.textContent !== 'lantern');
  const saving = stale.click();
  await stale.click();
  await id('quiz-next').click();
  await id('quiz-return').click();
  assert.equal(id('quiz-panel').hidden, false);
  assert.equal(id('quiz-status').textContent, messages.quizSaving[0]);
  assert.equal(id('quiz-queue').hidden, true);
  wait.resolve({ entry: lantern, added: true });
  await saving;
  assert.equal(id('quiz-status').textContent, messages.quizFailed[0]);
  assert.equal(id('quiz-retry').hidden, false);
  assert.equal(calls.length, 1);
  await id('quiz-retry').click();
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], calls[1]);
  assert.equal(id('quiz-queue').hidden, false);
  assert.equal(id('quiz-next').hidden, false);
});

test('reading quiz · changed word stays out of the queue and a late write cannot reopen a hidden quiz', async () => {
  const wait = deferred();
  let calls = 0;
  const { id, choose, store } = await open({ list: [], text: 'A lantern glows.', handlers: {
    reading_quiz_glosses: () => [['lantern', light]],
    queue_reading_miss: () => { if (!calls++) throw 'quizChanged'; return wait.promise; },
  } });
  await id('reader-quiz').click();
  await choose('lantern', false);
  assert.equal(id('quiz-status').textContent, messages.quizChanged[0]);
  assert.equal(id('quiz-retry').hidden, true);
  assert.equal(id('quiz-queue').hidden, true);
  await id('quiz-return').click();
  await id('reader-quiz').click();
  const saving = choose('lantern', false);
  await id('btn-settings').click();
  wait.resolve({ entry: { ...lantern, reading_quiz: true }, added: true });
  await saving;
  assert.deepEqual(store.saved().added, ['lantern']);
  assert.equal(id('quiz-panel').hidden, true);
  assert.equal(id('quiz-source').textContent, '');
});

test('reading quiz · a meaning distractor identifies its own article word while only the tested term is queued', async () => {
  const text = 'A lantern shone on the bridge.';
  const bridge = entry('bridge', 'a structure over water');
  const { id, choices, choose, writes } = await open({ list: [lantern, bridge], text });
  await id('reader-quiz').click();
  const target = id('quiz-task').textContent.includes('lantern') ? lantern : bridge;
  const other = target === lantern ? bridge : lantern;
  assert.deepEqual(choices().map(n => n.textContent).sort(), [light, bridge.gloss].sort());
  await choose(other.gloss);
  assert.equal(writes[0].word, target.word);
  assert.equal(id('quiz-source').textContent, text);
  assert.equal(id('quiz-source').querySelector('mark').textContent, target.word);
  assert.ok(id('quiz-explain').textContent.includes(messages.quizOtherWord[0].replace('{word}', other.word)));
  assert.ok(id('quiz-explain').textContent.includes(target.gloss));
});

test('reading quiz · a repeated anchor never yields an ambiguous sequence and a round uses at most six targets', () => {
  const text = [first, second, third, second].join(' ');
  const questions = quiz.create(create(text, [lantern, entry('compass', 'a navigation tool')]));
  assert.ok(questions.length > 0);
  assert.ok(!questions.some(q => ['before', 'after'].includes(q.kind) && q.clue === second));
  const list = 'pencil bicycle saddle donkey cotton scarf jacket fox path'.split(' ').map((w, i) => entry(w, 'item ' + i));
  const article = create(list.map(e => 'Maya saw a ' + e.word + '.').join(' '), list);
  const round = quiz.create(article);
  assert.equal(round.length, 6);
  assert.equal(new Set(round.map(q => q.word)).size, 6);
  for (const q of round) assert.equal(q.sentence.slice(q.offset, q.offset + q.token.raw.length), q.token.raw);
});

for (const [state, flags] of [['mastered', { stage: 8 }], ['archived', { archived: true }]]) {
  test('reading quiz · ' + state + ' synonym cannot be graded as a wrong answer', async () => {
    const meaning = 'a long upholstered seat';
    const text = 'Sofa and couch describe similar furniture.';
    const sofa = { ...entry('sofa', 'n. A long upholstered seat'), ...flags };
    const { id, choices, writes } = await open({ text, list: [sofa, entry('couch', meaning)] });
    await id('reader-quiz').click();
    const synonym = choices().find(button => button.textContent === 'Sofa');
    if (synonym) await synonym.click();
    assert.deepEqual(writes, [], 'choosing a word with the requested meaning must not queue couch');
    assert.equal(id('quiz-card').hidden, true, 'skip a reverse question with two matching words');
    assert.equal(id('quiz-info').textContent, messages.quizEmpty[0]);
  });
}

test('reading quiz · a different archived meaning still permits a genuine miss', async () => {
  const text = 'Maya placed a lantern beside the sofa.';
  const sofa = { ...entry('sofa', 'a long upholstered seat'), archived: true };
  const { id, choose, writes } = await open({ text, list: [sofa, lantern] });
  await id('reader-quiz').click();
  assert.equal(id('quiz-task').textContent, messages.quizWord[0].replace('{meaning}', light));
  await choose('lantern', false);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].word, 'lantern');
  assert.equal(writes[0].sentence, text);
});
