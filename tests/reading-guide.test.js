// No files, providers or live wordbooks. All articles and command replies are synthetic.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const { create } = require('../ui/lib/reader-article.js');
const { plan } = require('../ui/lib/paragraph-analysis.js');
const messages = require('../ui/lib/messages.js');

const entry = (word, stage = 0, archived = false) => ({
  word, stage, archived, definition: 'sample', gloss: 'sample', due: 2, tags: [], last_seen: 1, encounters: 1, sightings: [],
});
const base = () => [entry('tree', 8), entry('glow'), entry('shore', 0, true)];
const sample = 'Lantern lantern drifts.\r\n\r\nTrees glow.\nShore glow.\nTree.';

test('guide · full tokens, Unicode separators, inflections, coverage and stable ordering', () => {
  const source = '💡\n  \n' + sample + '\u2028glow café 42 id42 tree.\u2029Trees!';
  const report = plan(create(source, base()));
  assert.deepEqual(report.paragraphs.map(p => [p.first, p.density, p.coverage, p.level]), [
    [0, 100, 0, 'articleHard'], [3, 0, 100, 'articleEasy'], [5, 0, 100, 'articleModerate'],
    [7, 0, 100, 'articleEasy'], [8, 0, 100, 'articleEasy'], [10, 0, 100, 'articleEasy'],
  ]);
  assert.equal(report.hard, 1);
  assert.equal(report.paragraphs[2].stats.archived, 1);
  assert.deepEqual(report.order.map(p => p.number), [4, 6, 2, 5, 3, 1]);
  assert.deepEqual(report.words.map(t => [t.word, t.hits, t.hardHits]), [['lantern', 2, 2], ['drifts', 1, 1]]);
});

test('guide · exact 5% and 15% boundaries, classify before rounding, preserve long paragraphs', () => {
  const lines = ['tree '.repeat(19) + 'bud', 'tree '.repeat(17) + 'bud bud bud',
    'tree '.repeat(1699) + 'bud '.repeat(300)];
  const { paragraphs } = plan(create(lines.join('\n'), base()));
  assert.deepEqual(paragraphs.map(p => [p.level, p.density, p.coverage]), [
    ['articleEasy', 5, 95], ['articleModerate', 15, 85], ['articleHard', 15, 85],
  ]);
  assert.equal(paragraphs[2].stats.words, 1999);
  assert.equal(paragraphs[2].excerpt.endsWith('…'), true);
});

test('guide · priority favors challenging paragraphs and picks a real occurrence there', () => {
  const text = 'tree '.repeat(27) + 'bud bud sail.\nLantern sail.\nLantern.';
  const report = plan(create(text, base()));
  assert.deepEqual(report.words.map(t => [t.word, t.number, t.paragraphs]), [
    ['lantern', 2, 2], ['sail', 2, 2], ['bud', 1, 1],
  ]);
  assert.equal(report.words[1].token.start, text.lastIndexOf('sail'));
});

function memory() {
  const data = new Map();
  return { getItem: k => data.get(k) ?? null, setItem: (k, val) => data.set(k, val),
    saved: () => JSON.parse(data.get('glance.reader.v1')) };
}

async function open({ lang, list = base(), store = memory(), handlers = {} } = {}) {
  const lookups = [], writes = [], local = [];
  const app = await start('index', { ui_lang: lang }, {
    lexicon_list: () => structuredClone(list),
    reading_quiz_glosses: ({ words }) => {
      local.push([...words]);
      return words.includes('lantern') ? [['lantern', 'lantern\nn. portable light']] : [];
    },
    reading_lookup: args => { lookups.push(structuredClone(args)); return 'sample meaning'; },
    add_reading_word: args => {
      writes.push(structuredClone(args));
      const word = entry(args.word);
      list.push(word);
      return { entry: word, added: true };
    },
    ...handlers,
  }, undefined, undefined, { localStorage: store });
  const { id } = app;
  await id('btn-book').click();
  await id('lex-reader').click();
  const get = key => id('guide-' + key);
  const show = async text => {
    if (text) {
      id('reader-input').value = text;
      id('reader-start').click();
    }
    await id('reader-guide').click();
  };
  const paragraph = (i = 0) => get('paragraphs').children[i].children[0];
  const term = (i = 0) => get('words').children[i];
  return { ...app, list, store, get, show, paragraph, term, lookups, writes, local };
}

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test('guide · ' + (lang || 'default English') + ' · imported file to ranked paragraphs, preview and Wordbook', async () => {
    const { id, show, get, locale, term, paragraph, local, lookups, writes, store, list } = await open({ lang });
    assert.equal(locale(), lang || 'en');
    const file = id('reader-file'), bytes = new TextEncoder().encode(sample);
    file.files = [{ name: 'sample.txt', size: bytes.byteLength, arrayBuffer: async () => bytes.buffer }];
    await file.onchange();
    id('reader-start').click();
    assert.equal(id('reader-guide').textContent, messages.guideTitle[i]);
    await show();
    assert.equal(get('panel').hidden, false);
    assert.equal(id('reader-page').hidden, true);
    assert.deepEqual(local, [['lantern', 'drifts']]);
    assert.deepEqual(lookups, []);
    assert.match(paragraph().textContent, /Tree\./);
    assert.match(paragraph().textContent, /100%/);
    get('original').click();
    assert.ok(paragraph().className.includes('articleHard'));
    assert.ok(paragraph().textContent.includes(messages.articleHard[i]));
    get('hard').click();
    assert.equal(get('paragraphs').children.length, 1);
    assert.match(term().textContent, /portable light/);
    await term().children[1].click();
    assert.deepEqual(writes, [{ word: 'lantern', definition: 'lantern\nn. portable light', sentence: 'Lantern lantern drifts.' }]);
    assert.match(paragraph().textContent, /33\.3%/);
    assert.match(paragraph().textContent, /66\.7%/);
    await get('add').click();
    assert.deepEqual(lookups, [{ word: 'drifts' }]);
    assert.equal(get('hard').disabled, true);
    assert.equal(get('heading').textContent, messages.articleCovered[i]);
    assert.equal(get('prep').hidden, true);
    assert.deepEqual(store.saved().added, ['lantern', 'drifts']);
    get('return').click();
    assert.ok(id('reader-text').children[0].className.includes('learning'));
    assert.equal(store.saved().counts.hits, 0);
    const again = await open({ lang, store, list });
    await again.show();
    assert.equal(again.get('heading').textContent, messages.articleCovered[i]);
    assert.deepEqual(again.writes, []);
  });
}

test('guide · jump across pages and back, Escape returns without resetting a bookmark', async () => {
  const { show, get, paragraph, id, document, store, keydown, term } = await open();
  await show('tree '.repeat(102) + '\nLantern drift.\nTree.');
  get('hard').click();
  paragraph().click();
  assert.equal(store.saved().index, 102);
  assert.equal(document.activeElement, id('reader-text').children[2]);
  await show();
  term(1).children[0].click();
  assert.equal(store.saved().index, 103);
  await show();
  keydown('Escape');
  assert.equal(get('panel').hidden, true);
  assert.equal(document.activeElement, id('reader-guide'));
  assert.equal(store.saved().index, 103);
});

test('guide · hard paragraphs stay marked in the article across pages until coverage improves', async () => {
  const { show, id, get, document, window } = await open();
  await show('Tree.\n' + 'Lantern '.repeat(102) + '\nTrees.');
  get('return').click();
  const words = () => id('reader-text').children;
  assert.equal(words()[0].classList.contains('reader-hard'), false);
  assert.ok(words()[1].classList.contains('reader-hard'));
  assert.ok(words()[1].classList.contains('fresh'));
  assert.match(words()[1].getAttribute('aria-label'), /Challenging paragraph 2/);
  id('reader-next').click();
  assert.ok(words()[0].classList.contains('reader-hard-start'));
  assert.equal(words()[3].classList.contains('reader-hard'), false);
  window.applyLanguage('zh-TW');
  assert.match(words()[0].getAttribute('aria-label'), /第 2 段/);
  await show();
  await get('add').click();
  get('return').click();
  assert.equal(document.activeElement, id('reader-guide'));
  assert.equal(words()[0].classList.contains('reader-hard'), false);
  assert.ok(words()[0].classList.contains('learning'));
  assert.equal(id('reader-difficulty').hidden, true);
});

test('guide · bounded lists, live locale and only the visible preview page is collected', async () => {
  const { get, show, window, writes } = await open();
  await show('bud\nflower\nseed\nleaf\nbranch\ntrunk\nbee\nwasp\nhive\npollen');
  assert.equal(get('paragraphs').children.length, 5);
  assert.equal(get('words').children.length, 8);
  get('next').click();
  await get('later').click();
  window.applyLanguage('zh-TW');
  assert.ok(get('heading').textContent.includes('預習'));
  assert.equal(get('words').children.length, 2);
  await get('add').click();
  assert.deepEqual(writes.map(w => w.word), ['hive', 'pollen']);
  assert.equal(get('pages').hidden, true);
  assert.equal(get('words').children.length, 8);
});

test('guide · partial failure, manual meaning, failed save retry and concurrent duplicate', async () => {
  let saves = 0, lookups = 0;
  const { get, show, term, store } = await open({ handlers: {
    reading_lookup() { lookups++; throw 'dictionaryMiss'; },
    add_reading_word({ word, definition }) {
      if (word === 'lantern') return { entry: entry(word, 8), added: false };
      if (saves++ === 0) throw 'readerSaveFailed';
      assert.equal(definition, 'a small boat');
      return { entry: entry(word), added: true };
    },
  } });
  await show('Lantern skiff.');
  await get('add').click();
  assert.match(get('status').textContent, /1 already in Wordbook/);
  assert.deepEqual(store.saved().added, []);
  const input = term().children[2];
  input.value = 'a small boat';
  input.oninput();
  await term().children[1].click();
  assert.match(term().textContent, /Couldn’t save/);
  await get('add').click();
  assert.equal(saves, 2);
  assert.equal(lookups, 1);
  assert.deepEqual(store.saved().added, ['skiff']);
});

test('guide · Unicode paragraph boundaries keep neighboring paragraphs out of saved sightings', async () => {
  const { show, get, writes } = await open();
  // Both separators split the guide into paragraphs, even without punctuation.
  await show('Tree tree\u2028Lantern glow\u2029Tree');
  assert.equal(get('paragraphs').children.length, 3);
  get('hard').click();
  assert.equal(get('paragraphs').children.length, 1);
  await get('add').click();
  assert.deepEqual(writes.map(({ word, sentence }) => [word, sentence]), [['lantern', 'Lantern glow']]);
});

test('guide · a saved headword covers later inflections without redundant lookups or writes', async () => {
  const { get, show, writes, lookups } = await open();
  await show('Sail sail sails.');
  await get('add').click();
  assert.deepEqual(lookups, [{ word: 'sail' }]);
  assert.equal(writes.length, 1);
  assert.equal(get('prep').hidden, true);
});

test('guide · adding before the local pack answers must not send a locally defined word to lookup', async () => {
  let answer;
  const { show, get, writes, lookups } = await open({ handlers: {
    reading_quiz_glosses: () => new Promise(resolve => { answer = resolve; }),
  } });
  const reading = show('Moor.');
  const saving = get('add').click();
  get('add').click();
  await flush();
  answer([['moor', 'local definition']]);
  await reading;
  await saving;
  assert.deepEqual(lookups, []);
  assert.deepEqual(writes, [{ word: 'moor', definition: 'local definition', sentence: 'Moor.' }]);
});

test('guide · a manual gloss remains editable after a rejected write and a locale change', async () => {
  const definitions = [];
  const { show, get, term, window } = await open({ handlers: {
    reading_lookup: () => { throw 'dictionaryMiss'; },
    add_reading_word({ definition }) {
      definitions.push(definition);
      if (definitions.length === 1) throw 'readerSaveFailed';
      return { entry: entry('skiff'), added: true };
    },
  } });
  await show('Skiff.');
  await get('add').click();
  const field = () => term().children.find(n => n.tagName === 'INPUT');
  field().value = 'first draft';
  field().oninput();
  await get('add').click();
  window.applyLanguage('zh-CN');
  assert.equal(field()?.value, 'first draft');
  field().value = 'small boat';
  field().oninput();
  await get('add').click();
  assert.deepEqual(definitions, ['first draft', 'small boat']);
  assert.equal(get('prep').hidden, true);
});

test('guide · leaving during lookup cancels writes and isolates the replacement article', async () => {
  let release;
  const { show, id, get, writes, store } = await open({ handlers: {
    reading_lookup: () => new Promise(resolve => { release = resolve; }),
  } });
  await show('Drift sail.');
  const pending = get('add').click();
  await id('btn-settings').click();
  await id('btn-book').click();
  await id('lex-reader').click();
  id('reader-new').click();
  await show('Lantern.');
  release('old meaning');
  await pending;
  assert.deepEqual(writes, []);
  assert.equal(store.saved().text, 'Lantern.');
  assert.match(get('words').textContent, /portable light/);
});

test('guide · one pending write survives departure but cannot start a second one', async () => {
  let release, calls = 0;
  const { show, id, get, store } = await open({ handlers: {
    add_reading_word() { calls++; return new Promise(resolve => { release = resolve; }); },
  } });
  await show('Lantern drift.');
  const pending = get('add').click();
  get('add').click();
  assert.equal(id('reader-back').disabled, true);
  await id('btn-settings').click();
  await id('btn-book').click();
  await id('lex-reader').click();
  assert.equal(id('reader-new').disabled, true);
  release({ entry: entry('lantern'), added: true });
  await pending;
  await flush();
  assert.equal(calls, 1);
  assert.equal(id('reader-new').disabled, false);
  assert.deepEqual(store.saved().added, ['lantern']);
  assert.ok(id('reader-text').children[0].className.includes('learning'));
});
