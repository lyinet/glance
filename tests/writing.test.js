const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const messages = require('../ui/lib/messages.js');
const { match, check, targets } = require('../ui/lib/writing-checks.js');

test('writing · exact tokens, apostrophes, regular and irregular families, and phrase boundaries', () => {
  for (const [target, form] of [
    ['walk', 'walked'], ['study', 'studies'], ['studied', 'study'], ['stop', 'stopping'],
    ['hope', 'hoping'], ['run', 'RAN'], ['running', 'runs'], ['go', 'went'], ['child', 'children'],
    ['write', 'written'], ['big', 'bigger'], ["don't", 'Don’t'], ['bird', 'bird’s'], ['take off', 'took off'],
  ]) assert.equal(match('“' + form + '!”', target), form);
  for (const [target, text] of [
    ['cat', 'Concatenate catfish cater cat-like cat2 _cat 猫cat.'], ['win', 'Wind blows.'],
    ['run', 'Runned runing runner outrun.'], ['write', 'Re-write.'], ['go', 'Goed!'],
    ['study', 'Studys.'], ['take off', 'Take, off.'], ['plan', 'Plane.'],
  ]) assert.equal(match(text, target), '', text);
  assert.equal(match('I ran and run.', 'run'), 'run');
});

test('writing · five independent checks, quotes, sentence length boundaries and spelling tips', () => {
  assert.deepEqual(check('write', '“We wrote a letter yesterday!”'), {
    form: 'wrote', count: 5, length: true, capital: true, punctuation: true, spelling: [],
  });
  assert.deepEqual(check('run', 'we runing teh raaace'), {
    form: '', count: 4, length: false, capital: false, punctuation: false,
    spelling: ['runing → running', 'teh → the', 'raaace'],
  });
  assert.equal(check('read', 'Read '.repeat(30)).length, true);
  assert.equal(check('read', 'Read '.repeat(31)).length, false);
  assert.equal(check('read', "I don't read well-known books.").count, 5);
  assert.equal(check('read', 'Read well,').punctuation, false);
});

function entry(word, due = 300) {
  return { word, preview: { again: 1, hard: 2, good: 3, easy: 5 }, added: 10, due, reviews: 3, stage: 1, interval_days: 1, tags: [], sightings: [],
    gloss: 'a sample meaning', definition: '', encounters: 1, last_seen: 10 };
}
function memory() {
  const data = new Map();
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
}
const key = 'glance.writing.v1';
const list = [entry('write'), entry('run', 1), { ...entry('walk'), stage: 8 }, { ...entry('work'), archived: true }];

test('writing · source follows queue order and excludes invalid, archived and mastered targets', () => {
  const pools = targets([...list, entry('...')], ['unknown', 'run', 'work', 'walk', 'write'].map(word => ({ word })));
  assert.deepEqual(pools.today.map(e => e.word), ['run', 'write']);
  assert.deepEqual(pools.book.map(e => e.word), ['write', 'run']);
});

async function open({ lang, store = memory(), handlers = {}, entries = list } = {}) {
  const writes = [];
  let cards = [entry('run', 1)];
  const app = await start('index', { ui_lang: lang }, {
    lexicon_list: () => structuredClone(entries),
    echo_today: () => ({
      as_of: 100, next_due: null, ready_count: cards.length,
      items: cards, round: { cards, progress: { today_reviewed: 0, daily_goal: 15, current_streak: 0 } },
    }),
    queue_writing_miss: args => {
      writes.push(structuredClone(args));
      cards = [entry(args.marker.word, 1)];
      return { ...args.marker, due: 1 };
    },
    ...handlers,
  }, undefined, undefined, { localStorage: store });
  const { id } = app;
  await id('btn-book').click();
  await id('lex-writing').click();
  const field = id('writing-input');
  const type = text => { field.value = text; field.oninput(); };
  const submit = text => { type(text); return id('writing-check').click(); };
  return { ...app, type, submit, writes, field, store };
}

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test('writing · ' + (lang || 'default English') + ' · compose, revise, queue and open review', async () => {
    const { document, id, locale, field, submit, writes, store } = await open({ lang });
    assert.equal(locale(), lang ?? 'en');
    assert.equal(id('lex-writing').textContent, messages.writingTitle[i]);
    assert.equal(document.activeElement, field);
    assert.equal(id('view-writing').hidden, false);
    assert.equal(id('writing-word').textContent, 'run');
    await submit('   ');
    assert.equal(store.getItem(key), null);
    await submit('we run');
    const rows = id('writing-feedback');
    assert.equal(rows.children.length, 5);
    assert.equal(rows.children[2].textContent, '△ ' + messages.writingCapitalize[i]);
    assert.ok(rows.children[3].textContent.includes(messages.writingPunctuate[i]));
    await submit('We ran through the park.');
    assert.ok(rows.children.every(li => li.classList.contains('ok')));
    assert.equal(writes.length, 0);
    await id('writing-book').click();
    assert.equal(id('writing-word').textContent, 'write');
    assert.equal(field.value, '');
    await submit('I read teh short story.');
    assert.ok(rows.textContent.includes('teh → the'));
    assert.deepEqual(writes, [{ marker: { word: 'write', added: 10, due: 300, reviews: 3 } }]);
    assert.ok(id('writing-status').textContent.includes(messages.quizQueued[i].replace('{words}', 'write')));
    assert.equal(JSON.parse(store.getItem(key)).length, 3);
    await id('writing-queue').click();
    assert.equal(id('view-review').hidden, false);
    await id('queue-start').click();
    id('rv-show').click();
    assert.equal(id('rv-word').textContent, 'write');
  });
}

test('writing · 100 local sentences survive restart, retain target and reopen with translated feedback', async () => {
  const store = memory();
  store.setItem(key, JSON.stringify(Array.from({ length: 100 }, (_, i) => ({ word: 'old', sentence: 'Old ' + i, at: i + 1 }))));
  const first = await open({ store });
  const sentence = 'We ran past <b>the</b> lake.';
  await first.submit(sentence);
  assert.equal(JSON.parse(store.getItem(key)).length, 100);
  assert.equal(JSON.parse(store.getItem(key)).at(-1).sentence, 'Old 98');
  const { id, keydown, document } = await open({ store, lang: 'zh-TW', entries: [] });
  assert.equal(id('writing-card').hidden, true);
  const details = id('writing-history').firstElementChild;
  assert.ok(details.textContent.includes(sentence));
  details.open = true;
  details.ontoggle();
  assert.ok(details.textContent.includes(messages.writingForm[2].replace('{form}', 'ran')));
  keydown('Escape');
  await flush();
  assert.equal(document.activeElement, id('lex-writing'));
});

test('writing · empty queue, failed local save and unconfirmed IPC retry independently without duplicates', async () => {
  const store = memory();
  const save = store.setItem;
  let attempts = 0;
  store.setItem = (k, v) => { if (k === key) throw new Error(); save(k, v); };
  const { id, submit } = await open({ store, handlers: {
    echo_today: () => ({ items: [] }),
    queue_writing_miss: ({ marker }) => ++attempts === 1 ? null : { ...marker, due: 100 },
  } });
  assert.equal(id('writing-word').textContent, 'write');
  assert.equal(id('writing-info').textContent, messages.writingNoQueue[0]);
  await submit('I forgot my pen again.');
  assert.ok(id('writing-status').textContent.includes(messages.writingSaveFailed[0]));
  assert.ok(id('writing-status').textContent.includes(messages.writingQueueFailed[0]));
  await id('writing-check').click();
  store.setItem = save;
  await id('writing-check').click();
  assert.equal(attempts, 2);
  assert.equal(JSON.parse(store.getItem(key)).length, 1);
});

test('writing · pending queue locks controls, retry after failure saves one row and rejects changed targets', async () => {
  let reject;
  const { id, submit, store } = await open({ handlers: {
    queue_writing_miss: () => new Promise((_, fail) => { reject = fail; }),
  } });
  const pending = submit('I did not walk today.');
  assert.equal(id('writing-feedback').children.length, 5);
  assert.equal(id('writing-check').disabled, true);
  assert.equal(id('writing-back').disabled, true);
  reject('error');
  await pending;
  const retry = id('writing-check').click();
  reject('writingChanged');
  await retry;
  assert.equal(JSON.parse(store.getItem(key)).length, 1);
  assert.equal(id('writing-check').disabled, true);
  assert.ok(id('writing-status').textContent.includes(messages.writingChanged[0]));
});

test('writing · -ffer rejects a doubled r while stressed -fer still needs it', async () => {
  assert.equal(match('preferred', 'prefer'), 'preferred');
  assert.equal(match('referring', 'refer'), 'referring');
  assert.equal(match('prefered', 'prefer'), '');
  assert.equal(match('sufferring', 'suffer'), '');
  const { submit, writes } = await open({ entries: [entry('offer')] });
  await submit('She offerred me a seat.');
  assert.deepEqual(writes, [{ marker: { word: 'offer', added: 10, due: 300, reviews: 3 } }]);
});

for (const [word, form, sentence] of [
  ['offer', 'offered', 'She offered me a seat.'],
  ['suffer', 'suffering', 'The crops are suffering from drought.'],
  ['differed', 'differ', 'Our opinions differ on this point.'],
]) {
  test('writing · valid -ffer forms avoid a false queue entry · ' + form, async () => {
    const { id, submit, writes, store } = await open({ entries: [entry(word)] });
    assert.equal(id('writing-word').textContent, word);
    await submit(sentence);
    assert.deepEqual(writes, [], 'a recognized form must not change the target’s due date');
    assert.equal(id('writing-feedback').firstElementChild.textContent,
      '✓ ' + messages.writingForm[0].replace('{form}', form));
    assert.equal(JSON.parse(store.getItem(key))[0].sentence, sentence);
  });
}
