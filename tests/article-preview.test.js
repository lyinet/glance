// Synthetic articles, disposable command doubles and in-memory history only.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const { analyze, metrics, validRecord, historyLimit } = require('../ui/lib/article-analysis.js');
const { limit } = require('../ui/lib/reader-article.js');
const messages = require('../ui/lib/messages.js');

const key = 'glance.article-preview.v1';
const card = (word, stage = 0, archived = false) => ({
  word, stage, archived, gloss: 'sample', definition: 'sample', tags: [], sightings: [],
  encounters: 1, last_seen: 1, due: 86401, added: 1,
});
const memory = () => {
  const data = new Map();
  return {
    getItem: k => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, v),
    saved: () => JSON.parse(data.get(key) ?? '[]'),
  };
};
async function open({ ui_lang, store = memory(), list = [], handlers = {} } = {}) {
  const lookups = [], writes = [];
  const app = await start('index', { ui_lang }, {
    lexicon_list: () => structuredClone(list),
    reading_lookup: args => {
      lookups.push(structuredClone(args));
      return 'Meaning of ' + args.word;
    },
    add_reading_word: args => {
      writes.push(structuredClone(args));
      const existing = list.find(item => item.word === args.word);
      if (existing) return { added: false, entry: structuredClone(existing) };
      const entry = { ...card(args.word), definition: args.definition, sightings: [{ sentence: args.sentence, ts: 1 }] };
      list.push(entry);
      return { added: true, entry: structuredClone(entry) };
    },
    ...handlers,
  }, undefined, undefined, { localStorage: store });
  const { id } = app;
  await id('btn-book').click();
  await id('lex-article').click();
  assert.equal(id('view-article').hidden, false);
  assert.equal(id('view-lexicon').hidden, true);
  const get = part => id('article-' + part);
  const paste = text => {
    get('input').value = text;
    get('input').oninput();
    return get('analyze').click();
  };
  const boxes = () => get('words').children.map(row => row.querySelector('input'));
  const check = (index, checked = true) => {
    const box = boxes()[index];
    box.checked = checked;
    box.onchange();
  };
  return { ...app, get, paste, boxes, check, list, store, lookups, writes };
}

test('article preview · normalized first occurrences, Wordbook morphology and exact frequency ties', () => {
  const { stats, rows } = analyze("Trees glow! Moon. Café id42. Hill trees. MOON. can't CAN’T. Re‑enter re-enter. New.", [
    card('tree', 8), card('glow', 7), card('hill', 8, true),
  ]);
  assert.deepEqual(stats, { words: 11, hits: 7, fresh: 4, mastered: 2, learning: 1, archived: 1 });
  assert.deepEqual(rows.map(r => [r.word, r.hits, r.token.raw]), [
    ["can't", 2, "can't"], ['moon', 2, 'Moon'], ['re-enter', 2, 'Re‑enter'], ['new', 1, 'New'],
  ]);
  assert.deepEqual(metrics(stats), { density: 63.6, coverage: 36.4, mastery: 18.2, level: 'articleHard' });
});

test('article preview · difficulty boundaries use unrounded counts and distinguish mastery from coverage', () => {
  const score = (hits, learning = 0, archived = 0) =>
    metrics({ words: 20, hits, learning, archived, mastered: 20 - hits - learning - archived });
  assert.equal(score(1).level, 'articleEasy');
  assert.equal(score(1, 1).level, 'articleModerate');
  assert.equal(score(3).level, 'articleModerate');
  assert.equal(score(3, 0, 1).level, 'articleHard');
  assert.deepEqual(score(0, 20), { density: 0, coverage: 100, mastery: 0, level: 'articleModerate' });
  assert.deepEqual(score(0), { density: 0, coverage: 100, mastery: 100, level: 'articleEasy' });
});

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test('article preview · ' + (lang || 'default English') + ' · analyze, select, add, return and reopen', async () => {
    const list = [card('tree', 8), card('glow', 2), card('hill', 8, true)];
    const { id, get, paste, check, boxes, locale, document, keydown, store, lookups, writes } =
      await open({ ui_lang: lang, list });
    assert.equal(locale(), lang || 'en');
    assert.equal(document.activeElement, get('input'));
    assert.equal(id('lex-article').textContent, messages.articleTitle[i]);
    assert.equal(get('analyze').textContent, messages.articleAnalyze[i]);
    assert.equal(get('add').textContent, messages.articleAdd[i]);
    const source = 'Lantern glows! Trees glow. Lantern. Hill. Wind. Lantern.';
    await paste(source);
    assert.equal(document.activeElement, get('summary'));
    assert.ok(get('summary').textContent.includes(messages.articleHard[i]));
    for (const [name, value] of [['Density', '50'], ['Coverage', '50'], ['Mastery', '12.5']]) {
      assert.ok(get('summary').textContent.includes(messages['article' + name][i].replace(/\{\w+\}/, value)));
    }
    assert.deepEqual(boxes().map(b => b.value), ['lantern', 'wind']);
    assert.ok(get('words').firstElementChild.textContent.includes(messages.articleFrequency[i].replace('{count}', '3')));
    assert.equal(get('add').disabled, true);
    assert.deepEqual(lookups, []);
    check(0);
    assert.equal(get('add').disabled, false);
    await get('add').click();
    await get('add').click();
    assert.deepEqual(lookups, [{ word: 'lantern' }]);
    assert.deepEqual(writes, [{ word: 'lantern', definition: 'Meaning of lantern', sentence: 'Lantern glows!' }]);
    assert.equal(get('status').textContent, messages.articleSaved[i].replace('{added}', '1'));
    assert.deepEqual(boxes().map(b => b.value), ['wind']);
    assert.ok(get('summary').textContent.includes(messages.articleCoverage[i].replace('{coverage}', '87.5')));
    const [record] = store.saved();
    assert.equal(record.hits, 4);
    assert.equal(record.fresh, 2);
    assert.ok(validRecord(record));
    assert.doesNotMatch(store.getItem(key), /lantern|wind|glow/i);
    keydown('Escape');
    await flush();
    assert.equal(id('view-lexicon').hidden, false);
    assert.equal(document.activeElement, id('lex-article'));
    await id('lex-article').click();
    assert.equal(get('input').value, '');
    assert.equal(get('result').hidden, true);
    assert.equal(get('history').children.length, 1);
    assert.ok(get('history').textContent.includes(messages.articleDensity[i].replace('{density}', '50')));
    list.push(card('wind', 8));
    await paste(source);
    assert.equal(get('list').hidden, true);
    assert.equal(get('heading').textContent, messages.articleCovered[i]);
    assert.equal(store.saved()[0].mastered, 2);
  });
}

test('article preview · select by page, preserve checks, save once in frequency order', async () => {
  const { get, paste, check, boxes, writes } = await open();
  const words = Array.from({ length: 23 }, (_, i) => 'word' + String.fromCharCode(97 + i));
  await paste(words.join(' '));
  assert.equal(boxes().length, 20);
  check(0);
  await get('next').click();
  assert.equal(boxes().length, 3);
  await get('toggle').click();
  assert.equal(get('toggle').textContent, messages.articleDeselect[0]);
  check(1, false);
  await get('prev').click();
  assert.equal(boxes()[0].checked, true);
  assert.equal(get('selected').textContent, '3 selected');
  await get('add').click();
  assert.deepEqual(writes.map(row => row.word), ['worda', 'wordu', 'wordw']);
  assert.equal(get('pages').hidden, true);
  assert.equal(get('add').disabled, true);
});

test('article preview · retain bounded numeric history across webviews, reject corrupted or inaccessible storage', async () => {
  const { store, paste, get } = await open();
  for (let i = 1; i <= historyLimit + 2; i++) await paste('moon '.repeat(i));
  assert.deepEqual(store.saved().map(r => r.words), Array.from({ length: historyLimit }, (_, i) => historyLimit + 2 - i));
  assert.equal(get('history').children.length, historyLimit);
  const other = await open({ store, ui_lang: 'zh-TW' });
  assert.equal(other.get('history').children.length, historyLimit);
  assert.ok(other.get('history').textContent.includes(messages.articleHard[2]));
  store.setItem(key, JSON.stringify([{ ...store.saved()[0], hits: -1 }]));
  const original = store.getItem(key);
  const broken = await open({ store });
  await broken.paste('forest');
  assert.equal(broken.get('storage').textContent, messages.articleReadFailed[0]);
  assert.equal(store.getItem(key), original);
  const full = await open({ store: { ...memory(), setItem() { throw Error('full'); } } });
  await full.paste('moon');
  assert.equal(full.get('storage').textContent, messages.articleSaveFailed[0]);
  assert.equal(full.get('result').hidden, false);
});

test('article preview · input edits remove stale selections, invalid and oversized articles never enter history', async () => {
  const { get, paste, check, store, writes } = await open();
  await paste('nest');
  check(0);
  get('input').value = 'moon';
  get('input').oninput();
  assert.equal(get('result').hidden, true);
  await get('add').click();
  assert.deepEqual(writes, []);
  for (const text of ['123', '非英文', 'a\0b', '', 'café id42']) {
    await paste(text);
    assert.equal(get('error').textContent, messages.readerInvalid[0]);
  }
  await paste('moon ' + '树'.repeat(Math.ceil(limit / 3)));
  assert.equal(get('error').textContent, messages.readerTooLarge[0]);
  assert.equal(store.saved().length, 1);
});

test('article preview · failed lookups allow a manual meaning, failed saves reuse the definition', async () => {
  const calls = [], attempted = [];
  const { get, paste, boxes } = await open({ handlers: {
    reading_lookup({ word }) {
      calls.push(word);
      if (word === 'fir') throw 'dictionaryMiss';
      return 'meaning of ' + word;
    },
    add_reading_word({ word, definition }) {
      attempted.push([word, definition]);
      if (word === 'oak' && attempted.length === 1) return { added: true, entry: card('other') };
      return { added: true, entry: card(word) };
    },
  } });
  await paste('Fir oak pine.');
  await get('toggle').click();
  await get('add').click();
  assert.deepEqual(boxes().map(b => [b.value, b.checked]), [['fir', true], ['oak', true]]);
  assert.match(get('status').textContent, /1 added.*2 failed/);
  const manual = get('words').firstElementChild.lastElementChild;
  assert.equal(manual['aria-label'], 'Meaning for fir');
  manual.value = 'evergreen';
  manual.oninput();
  await get('add').click();
  assert.deepEqual(calls, ['fir', 'oak', 'pine']);
  assert.deepEqual(attempted, [['oak', 'meaning of oak'], ['pine', 'meaning of pine'],
    ['fir', 'evergreen'], ['oak', 'meaning of oak']]);
  assert.equal(get('list').hidden, true);
  assert.match(get('status').textContent, /2 added/);
});

test('article preview · concurrent duplicates retain mastery and never claim new scheduling', async () => {
  const { get, paste, check, list } = await open();
  await paste('Glow glows.');
  check(0);
  list.push(card('glow', 8));
  await get('add').click();
  assert.equal(list.length, 1);
  assert.equal(get('list').hidden, true);
  assert.match(get('summary').textContent, /Mastered 100%/);
  assert.doesNotMatch(get('status').textContent, /scheduled for review/i);
  assert.equal(get('status').textContent, messages.articleSkipped[0].replace('{skipped}', '1'));
});

test('article preview · a newly covered inflection no longer offers an impossible retry', async () => {
  const { get, paste } = await open({ handlers: {
    reading_lookup: ({ word }) => word === 'trees' ? '' : 'a plant',
  } });
  await paste('Trees trees tree.');
  await get('toggle').click();
  await get('add').click();
  assert.equal(get('list').hidden, true);
  assert.match(get('summary').textContent, /coverage 100%/);
  assert.doesNotMatch(get('status').textContent, /Retry/);
});

test('article preview · lock a pending write, stop on departure and ignore late UI updates', async () => {
  const pending = Promise.withResolvers();
  const calls = [];
  const { id, get, paste, boxes, lookups, document } = await open({ handlers: {
    add_reading_word({ word }) { calls.push(word); return pending.promise; },
  } });
  await paste('Alpha beta');
  await get('toggle').click();
  const saving = get('add').click();
  await flush();
  assert.ok(boxes().every(b => b.disabled));
  assert.equal(get('add').disabled, true);
  await get('add').click();
  await id('btn-settings').click();
  const focus = document.activeElement;
  pending.resolve({ added: true, entry: card('alpha') });
  await saving;
  assert.deepEqual(calls, ['alpha']);
  assert.deepEqual(lookups, [{ word: 'alpha' }]);
  assert.equal(document.activeElement, focus);
  assert.equal(id('view-article').hidden, true);
  assert.equal(get('words').children.length, 0);
});

test('article preview · reentry during lookup accepts a new article and protects its pending write', async () => {
  const lookup = Promise.withResolvers(), write = Promise.withResolvers();
  const submitted = [];
  const { id, get, paste, document } = await open({ handlers: {
    reading_lookup: ({ word }) => word === 'river' ? lookup.promise : 'a tall plant',
    add_reading_word({ word }) { submitted.push(word); return write.promise; },
  } });
  await paste('River');
  await get('toggle').click();
  const first = get('add').click();
  await id('btn-settings').click();
  await id('btn-book').click();
  await id('lex-article').click();
  assert.equal(get('input').disabled, false, 'abandoned lookup blocks the next article');
  assert.equal(get('back').disabled, false);
  assert.equal(document.activeElement, get('input'));

  await paste('Tree');
  await get('toggle').click();
  const second = get('add').click();
  await flush();
  assert.deepEqual(submitted, ['tree']);
  lookup.resolve('a stream');
  await first;
  assert.equal(get('input').value, 'Tree');
  assert.equal(get('add').disabled, true, 'old lookup released a newer write');
  assert.equal(get('input').disabled, true);
  assert.match(get('status').textContent, /Adding tree/);

  // An already submitted native write must still exclude another submission.
  await id('btn-settings').click();
  await id('btn-book').click();
  await id('lex-article').click();
  assert.equal(get('input').disabled, true);
  write.resolve({ added: true, entry: card('tree') });
  await second;
  assert.equal(get('input').disabled, false);
  assert.equal(get('result').hidden, true);
  assert.deepEqual(submitted, ['tree']);
});

test('article preview · leaving during lookup sends no write even after reentry', async () => {
  const pending = Promise.withResolvers();
  const { id, get, paste, writes } = await open({ handlers: { reading_lookup: () => pending.promise } });
  await paste('River');
  await get('toggle').click();
  const saving = get('add').click();
  await id('btn-settings').click();
  await id('btn-book').click();
  await id('lex-article').click();
  pending.resolve('a stream');
  await saving;
  assert.deepEqual(writes, []);
  assert.equal(get('input').disabled, false);
  assert.equal(get('input').value, '');
  assert.equal(get('result').hidden, true);
});

test('article preview · failed Wordbook reads allow retry without recording an empty book', async () => {
  let count = 0;
  const { id, get, paste, store, document } = await open({ handlers: {
    lexicon_list() {
      if ([2, 4].includes(++count)) throw Error('read');
      return [card('oak', 8)];
    },
  } });
  await paste('Oak');
  assert.equal(get('error').textContent, messages.articleLoadFailed[0]);
  assert.equal(store.saved().length, 0);
  await get('analyze').click();
  assert.equal(store.saved()[0].mastered, 1);
  await get('back').click();
  assert.equal(get('error').textContent, messages.sentenceReturnFailed[0]);
  assert.equal(document.activeElement, get('back'));
  await get('back').click();
  assert.equal(document.activeElement, id('lex-article'));
});
