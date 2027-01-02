const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const { findPairs, questions, contrast, context, grade, discover, validRecord } = require('../ui/lib/confusion-pairs.js');
const messages = require('../ui/lib/messages.js');

function entry(word, gloss, extra = {}) {
  return { word, gloss, definition: '', added: 10, last_seen: 10, reviews: 1, due: 300,
    stage: 1, archived: false, sightings: [], tags: [], encounters: 1, interval_days: 2,
    preview: { again: 1, hard: 2, good: 3, easy: 5 }, ...extra };
}

const shape = [entry('quiet', 'silent'), entry('quite', 'rather')];
const sound = [entry('flour', 'ground grain'), entry('flower', 'a bloom')];

test('confusion · transposition, deletion, substitution, homophones, IPA and rule matches', () => {
  for (const [a, b, kind] of [
    ['quiet', 'quite', 'shape'], ['form', 'from', 'shape'], ['desert', 'dessert', 'shape'],
    ['loose', 'lose', 'shape'], ['later', 'latter', 'shape'], ['ship', 'sheep', 'sound'],
    ['adapt', 'adopt', 'shape'], ['sea', 'see', 'sound'], ['knight', 'night', 'sound'],
    ['right', 'write', 'sound'], ['their', 'there', 'sound'], ['phase', 'fase', 'sound'],
  ]) {
    for (const random of [() => 0, () => 0.99]) {
      const pairs = findPairs([entry(a, 'first'), entry(b, 'second')], random);
      assert.equal(pairs.length, 1, a + '/' + b);
      assert.equal(pairs[0].kind, kind, a + '/' + b);
      assert.equal(contrast(a, b).join(''), a);
      assert.equal(contrast(b, a).join(''), b);
    }
  }
  const ipa = findPairs([
    entry('berry', '', { definition: 'berry  /ˈberi/\nn. fruit' }),
    entry('bury', 'to put underground', { definition: 'bury  /berɪ/\nv. to put underground' }),
  ]);
  assert.equal(ipa[0].kind, 'sound');
  assert.deepEqual([ipa[0].a.clue, ipa[0].b.clue].sort(), ['fruit', 'to put underground']);
  assert.deepEqual(contrast('quiet', 'quite'), ['qui', 'et', '']);
  assert.deepEqual(contrast('dessert', 'desert'), ['des', 's', 'ert']);
});

test('confusion · excludes duplicates, inactive cards, matching meanings and leaked answers', () => {
  for (const second of [
    null, entry('Quiet', 'still'), entry('quite', 'silent!'), entry('quite', 'QUIET or calm'),
    entry('quite', 'quite unusual'), entry('quite', ''), entry('quite', '', { definition: 'quite /kwaɪt/' }),
    entry('quite', 'rather', { stage: 8 }), entry('quite', 'rather', { archived: true }),
    entry('quite', 'rather', { due: -1 }), entry('quite', 'rather', { reviews: undefined }),
    entry('quiet!', 'rather'), entry('quietly', 'softly'), entry('quiets', 'makes silent'),
  ]) assert.equal(findPairs([shape[0], second]).length, 0);
  assert.deepEqual(findPairs([]), []);
});

test('confusion · disjoint pairs, two directions and bounded rounds', () => {
  const input = [...shape, ...sound];
  const pairs = findPairs(input);
  assert.deepEqual(pairs.map(p => p.kind).sort(), ['shape', 'sound']);
  const tasks = questions(pairs);
  assert.deepEqual(tasks.map(q => q.target.word).sort(), input.map(e => e.word).sort());
  for (const { target, other, options } of tasks) {
    assert.notEqual(target.word, other.word);
    assert.ok(options.includes(target) && options.includes(other));
  }
  const words = 'sea see right write flour flower night knight fair fare weather whether weak week hear here deer dear blue blew'.split(' ');
  const round = findPairs(words.map((word, i) => entry(word, 'meaning ' + i)));
  assert.equal(round.length, 8);
  assert.equal(new Set(questions(round).map(q => q.target.word)).size, 16);
});

const key = 'glance.confusion.v1';
function memory() {
  const data = new Map();
  return { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
}
async function open({ lang, entries = [...shape, ...sound], save, store = memory() } = {}) {
  const requests = [], cards = [];
  const app = await start('index', { ui_lang: lang }, {
    lexicon_list: () => structuredClone(entries),
    queue_confusion_miss: request => {
      requests.push(structuredClone(request));
      if (save) return save(request);
      return [request.target, request.other].map(({ marker }) => {
        if (!cards.some(e => e.word === marker.word)) cards.push({ ...entries.find(e => e.word === marker.word), due: 1 });
        return { ...marker, due: 1 };
      });
    },
    echo_today: () => ({
      as_of: 100, next_due: null, ready_count: cards.length, items: cards,
      round: { cards, progress: { today_reviewed: 0, daily_goal: 15, current_streak: 0 } },
    }),
  }, undefined, undefined, { localStorage: store });
  const { id } = app;
  await id('btn-book').click();
  await id('lex-confusion').click();
  const target = () => entries.find(e => id('confusion-prompt').textContent.includes(e.gloss)).word;
  const option = right => id('confusion-options').children.find(b => (b.textContent === target()) === right);
  return { ...app, target, option, requests, store };
}

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test('confusion · ' + (lang || 'default English') + ' · find, compare, complete and review a miss', async () => {
    const { id, target, option, requests, locale } = await open({ lang });
    assert.equal(locale(), lang || 'en');
    assert.equal(id('view-confusion').hidden, false);
    assert.equal(id('lex-confusion').textContent, messages.confusionTitle[i]);
    const list = id('confusion-pairs');
    assert.equal(list.children.length, 2);
    assert.ok(list.textContent.includes(messages.confusionShape[i]));
    assert.ok(list.textContent.includes(messages.confusionSound[i]));
    await id('confusion-start').click();
    const first = target();
    for (let n = 0; n < 4; n++) {
      const word = target();
      assert.match(id('confusion-blank').textContent, /____/);
      const selected = option(n > 0);
      await selected.click();
      await selected.click();
      assert.equal(requests.length, 1);
      assert.equal(requests[0].target.marker.word, first);
      assert.notEqual(requests[0].other.marker.word, first);
      const feedback = id('confusion-compare');
      assert.equal(feedback.children.length, 2);
      assert.ok(feedback.textContent.includes(word));
      assert.ok(id('confusion-answer').textContent.includes(word));
      assert.ok(id('confusion-options').children.every(b => b.disabled));
      await id('confusion-next').click();
    }
    assert.equal(id('confusion-info').textContent, messages.quizScore[i].replace('{correct}', 3).replace('{total}', 4));
    assert.equal(id('confusion-status').textContent, messages.quizQueued[i].replace('{words}', first + ' · ' + requests[0].other.marker.word));
    await id('confusion-queue').click();
    assert.equal(id('view-review').hidden, false);
    await id('queue-start').click();
    id('rv-show').click();
    assert.equal(id('rv-word').textContent, first);
  });
}

test('confusion · reverse miss uses confirmed due date and retry never advances the score', async () => {
  let calls = 0;
  const { id, requests, option } = await open({ entries: shape, save: ({ target, other }) =>
    ++calls === 1 ? [{ ...target.marker, due: 9 }, { ...other.marker, word: 'wrong' }] :
      [{ ...target.marker, due: 9 }, { ...other.marker, due: 9 }] });
  id('confusion-start').click();
  await option(false).click();
  assert.equal(id('confusion-status').textContent, messages.confusionFailed[0]);
  assert.equal(id('confusion-retry').hidden, false);
  id('confusion-next').click();
  await id('confusion-retry').click();
  assert.deepEqual(requests[0], requests[1]);
  id('confusion-next').click();
  await option(false).click();
  assert.equal(requests[2].other.marker.due, 9);
  assert.equal(requests[2].target.marker.word, requests[1].other.marker.word);
  id('confusion-next').click();
  assert.match(id('confusion-info').textContent, /0 out of 2/);
  assert.equal(id('confusion-again').hidden, false);
  id('confusion-again').click();
  assert.equal(id('confusion-card').hidden, false);
});

test('confusion · pending write locks navigation, changed pair is never reported as queued', async () => {
  let reject;
  const app = await open({ entries: shape, save: () => new Promise((_, fail) => { reject = fail; }) });
  const { id, option, keydown, document } = app;
  id('confusion-start').click();
  const pending = option(false).click();
  keydown('Escape');
  await flush();
  assert.equal(id('view-confusion').hidden, false);
  assert.equal(id('confusion-queue').disabled, true);
  reject('confusionChanged');
  await pending;
  assert.equal(id('confusion-status').textContent, messages.confusionChanged[0]);
  assert.equal(id('confusion-retry').hidden, true);
  keydown('Escape');
  await flush();
  assert.equal(document.activeElement, id('lex-confusion'));
});

test('confusion · empty or ineligible Wordbook shows guidance and allows return', async () => {
  const { id } = await open({ entries: [shape[0], { ...shape[1], archived: true }] });
  assert.equal(id('confusion-start').hidden, true);
  assert.equal(id('confusion-info').textContent, messages.confusionEmpty[0]);
  await id('confusion-back').click();
  assert.equal(id('view-lexicon').hidden, false);
});

test('confusion · rejects same-family forms without suppressing legitimate minimal pairs', () => {
  for (const [a, b] of [['run', 'ran'], ['sing', 'sang'], ['man', 'men'], ['sit', 'sat'],
    ['write', 'wrote'], ['walk', 'walks'], ['love', 'loved'], ['study', 'studies'], ['try', 'tried']]) {
    const input = [entry(a, 'first', { definition: a + ' /tes/' }), entry(b, 'second', { definition: b + ' /tes/' })];
    assert.equal(findPairs(input).length, 0, a + '/' + b);
  }
  for (const [a, b] of [['form', 'from'], ['adapt', 'adopt'], ['win', 'wind']]) {
    assert.equal(findPairs([entry(a, 'first'), entry(b, 'second')]).length, 1);
  }
});

test('confusion · irregular forms and regional variants stay out of the spelling index', () => {
  for (const words of ['win won', 'ride rode', 'grow grew', 'fall fell', 'lose lost',
    'color colour', 'center centre', 'gray grey', 'organize organise', 'recognised recognized']) {
    const input = words.split(' ').map((word, i) => entry(word, 'sense ' + i));
    assert.equal(findPairs(input).length, 0, words);
    assert.equal(findPairs(input.reverse()).length, 0, words);
  }
});

test('confusion · cloze uses a unique whole token, skips both options together and supports definition examples', () => {
  const pair = findPairs([
    entry('form', 'a document', { sightings: [
      { sentence: 'Complete the form in ink.' }, { sentence: 'This form is from Ana.' },
      { sentence: 'Form one, form two.' }, { sentence: 'We need to reform this.' },
    ] }),
    entry('from', 'starting at', { definition: 'from /frəm/\nprep. starting at\n\nThe train comes from Leeds.' }),
  ]);
  const tasks = questions(pair);
  const blanks = tasks.map(q => context(q.target, q.other).blank).sort();
  assert.deepEqual(blanks, ['Complete the ____ in ink.', 'The train comes ____ Leeds.']);
  const [fallback] = findPairs([entry('bat', 'a flying mammal'), entry('hat', 'a head covering')]);
  assert.equal(context(fallback.a, fallback.b), null);
});

test('confusion · pair grading is symmetric, resets on miss and retires after three consecutive hits', () => {
  const [q, reverse] = questions(findPairs(shape));
  const miss = grade([], q, q.other);
  assert.equal(miss.right, false);
  assert.ok(validRecord(miss.records[0]));
  assert.deepEqual(miss.records[0].words, ['quiet', 'quite']);
  assert.equal(grade([], q, q.target).records.length, 0);
  let result = grade(miss.records, reverse, reverse.target);
  assert.equal(result.streak, 1);
  result = grade(result.records, q, q.other);
  assert.equal(result.streak, 0);
  assert.equal(result.records.length, 1);
  for (const n of [1, 2, 3]) {
    result = grade(result.records, reverse, reverse.target);
    assert.equal(result.streak, n);
  }
  assert.deepEqual(result.records, []);
  const recreated = [{ ...shape[0], added: 11 }, shape[1]];
  assert.equal(discover(recreated, miss.records).pending.length, 0);
  assert.equal(discover([...sound, ...shape], miss.records).pairs[0].a.key, 'quiet');
});

test('confusion · persistent list, cloze cards, reverse scoring and removal across rounds', async () => {
  const store = memory();
  const first = await open({ entries: shape, store });
  const details = first.id('confusion-pairs').firstElementChild.firstElementChild;
  assert.match(details.textContent, /Please keep the library quiet/);
  assert.match(details.textContent, /The walk was quite long/);
  first.id('confusion-start').click();
  await first.option(false).click();
  assert.equal(JSON.parse(store.getItem(key))[0].streak, 0);
  assert.match(first.id('confusion-list').textContent, /0\/3/);
  const later = await open({ entries: shape, store, lang: 'zh-TW' });
  assert.match(later.id('confusion-list').textContent, /quiet \/ quite/);
  later.id('confusion-start').click();
  for (const n of [1, 2, 3]) {
    assert.ok(later.id('confusion-blank').textContent.includes('____'));
    await later.option(true).click();
    const saved = JSON.parse(store.getItem(key));
    if (n === 3) {
      assert.deepEqual(saved, []);
      assert.equal(later.id('confusion-notice').textContent, messages.confusionRemoved[2]);
    } else {
      assert.equal(saved[0].streak, n);
      later.id('confusion-next').click();
      if (n === 2) later.id('confusion-again').click();
    }
  }
  assert.equal(later.requests.length, 0);
});

test('confusion · unreadable list is preserved and a fallback cloze still queues both cards', async () => {
  const store = memory();
  store.setItem(key, 'invalid');
  const { id, option } = await open({ entries: [entry('bat', 'a mammal'), entry('hat', 'headwear')], store });
  id('confusion-start').click();
  assert.match(id('confusion-blank').textContent, /The word “____” means/);
  await option(false).click();
  assert.match(id('confusion-status').textContent, /bat.*hat|hat.*bat/);
  assert.equal(id('confusion-notice').textContent, messages.confusionStorage[0]);
  assert.equal(store.getItem(key), 'invalid');
});

for (const reopen of [false, true]) {
  test('confusion · delayed pair confirmation after Settings' + (reopen ? ' and reentry' : ''), async () => {
    let confirm;
    const app = await open({ entries: shape, save: ({ target, other }) =>
      new Promise(resolve => {
        confirm = () => resolve([target, other].map(({ marker }) => ({ ...marker, due: 1 })));
      }) });
    const { id, store, document, requests, option } = app;
    await id('confusion-start').click();
    const pending = option(false).click();
    assert.equal(id('confusion-status').textContent, messages.confusionSaving[0]);
    await id('btn-settings').click();
    assert.equal(id('view-settings').hidden, false);
    if (reopen) {
      await id('btn-book').click();
      await id('lex-confusion').click();
      assert.equal(id('view-confusion').hidden, false);
      assert.equal(id('confusion-start').disabled, true);
      await id('confusion-start').click();
      assert.equal(id('confusion-card').hidden, true);
    }
    const focus = document.activeElement;
    assert.equal(store.getItem(key), null, 'no list entry until both dates are confirmed');
    confirm();
    await pending;
    assert.equal(requests.length, 1);
    assert.equal(document.activeElement, focus, 'late replies must not move focus');
    const saved = JSON.parse(store.getItem(key) || '[]');
    assert.equal(saved.length, 1, 'both cards are due but their confirmed miss is missing from the list');
    assert.deepEqual(saved[0].words, ['quiet', 'quite']);
    assert.equal(saved[0].streak, 0);
    if (!reopen) {
      assert.equal(id('view-settings').hidden, false);
      await id('btn-book').click();
      await id('lex-confusion').click();
    }
    assert.match(id('confusion-list').textContent, /quiet \/ quite.*0\/3/);
    assert.equal(id('confusion-start').disabled, false);
    assert.equal(id('confusion-card').hidden, true);
  });
}

test('confusion · delayed invalid receipt after reentry preserves the prior streak and unlocks practice', async () => {
  const store = memory();
  const previous = [{ words: ['quiet', 'quite'], added: [10, 10], kind: 'shape', streak: 2 }];
  store.setItem(key, JSON.stringify(previous));
  let reply;
  const { id, option, document } = await open({ entries: shape, store, save: ({ target, other }) =>
    new Promise(resolve => {
      reply = () => resolve([{ ...target.marker, due: 1 }, { ...other.marker, due: 1, reviews: 99 }]);
    }) });
  id('confusion-start').click();
  const pending = option(false).click();
  await id('btn-settings').click();
  await id('btn-book').click();
  await id('lex-confusion').click();
  const focus = document.activeElement;
  reply();
  await pending;
  assert.deepEqual(JSON.parse(store.getItem(key)), previous);
  assert.match(id('confusion-list').textContent, /2\/3/);
  assert.equal(document.activeElement, focus);
  assert.equal(id('confusion-status').textContent, '');
  assert.equal(id('confusion-start').disabled, false);
  id('confusion-start').click();
  await option(true).click();
  assert.deepEqual(JSON.parse(store.getItem(key)), []);
});
