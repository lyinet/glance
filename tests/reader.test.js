// Synthetic articles, ephemeral storage and local command doubles only.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const { create, context, pageSize, limit } = require('../ui/lib/reader-article.js');
const messages = require('../ui/lib/messages.js');

const key = 'glance.reader.v1';
const entry = (word, stage = 0, archived = false, definition = word + '\nn. sample') => ({
  word, stage, archived, definition, gloss: 'sample', tags: [], sightings: [], due: 1, encounters: 1, last_seen: 1,
});
const storage = () => {
  const data = new Map();
  return {
    getItem: name => data.get(name) ?? null,
    setItem: (name, value) => data.set(name, value),
    removeItem: name => data.delete(name),
    saved: () => JSON.parse(data.get(key) || 'null'),
  };
};
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}
const file = raw => {
  const bytes = typeof raw === 'string' ? new TextEncoder().encode(raw) : raw;
  return { name: 'synthetic.txt', size: bytes.byteLength, arrayBuffer: async () => bytes.buffer };
};
async function open({ ui_lang, list = [], store = storage(), handlers = {} } = {}) {
  const lookups = [], writes = [];
  const app = await start('index', { ui_lang }, {
    lexicon_list: () => structuredClone(list),
    reading_lookup: args => {
      lookups.push(structuredClone(args));
      return args.word + '\nn. a portable light';
    },
    add_reading_word: args => {
      writes.push(structuredClone(args));
      const item = entry(args.word, 0, false, args.definition);
      item.sightings.push({ sentence: args.sentence, ts: 1, app: 'Glance' });
      list.push(item);
      return { entry: structuredClone(item), added: true };
    },
    ...handlers,
  }, undefined, undefined, { localStorage: store });
  const { id } = app;
  await id('btn-book').click();
  await id('lex-reader').click();
  assert.equal(id('view-reader').hidden, false);
  assert.equal(id('view-lexicon').hidden, true);
  const get = part => id('reader-' + part);
  const paste = value => {
    get('input').value = value;
    return get('start').click();
  };
  const load = source => {
    get('file').files = [source];
    return get('file').onchange();
  };
  return { ...app, list, store, lookups, writes, get, paste, load, words: () => get('text').children };
}

test('article reader · classify whole tokens, prefer exact words and preserve punctuation and offsets', () => {
  const text = "A café. 💡 ‘Cat’s’ jumped running. RUNNING! Cats can't re‑enter id42 abc_2 x3. Wind.";
  const a = create(text, [entry('cat', 8), entry('cats', 1), entry('jump', 9, true), entry('run', 7),
    entry('win', 8), entry('re-enter', 8), entry("can’t", 8)]);
  assert.deepEqual(a.tokens.map(t => t.form.state), ['fresh', 'mastered', 'archived', 'learning', 'learning',
    'learning', 'mastered', 'mastered', 'fresh']);
  for (const t of a.tokens) assert.equal(text.slice(t.start, t.start + t.raw.length), t.raw);
  assert.deepEqual(a.counts, { words: 9, hits: 2, fresh: 2, learning: 2, mastered: 3, archived: 1 });
  assert.equal(context(text, a.tokens[1]), '💡 ‘Cat’s’ jumped running.');
  assert.equal(context(text, a.tokens[4]), 'RUNNING!');
});

test('article reader · long context keeps the selected occurrence within 220 Unicode characters', () => {
  const text = 'Moon. ' + '🌳'.repeat(500) + ' Moon glows ' + '🌳'.repeat(500);
  const article = create(text, []);
  const sentence = context(text, article.tokens[1]);
  assert.ok(sentence.includes(' Moon glows '));
  assert.equal(Array.from(sentence).length, 220);
  assert.ok(sentence.isWellFormed());
});

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test('article reader · ' + (lang || 'default English') + ' · paste, highlight, look up, add and reopen with current mastery', async () => {
    const list = [entry('glow', 8), entry('tree', 4), entry('hill', 8, true)];
    const { id, get, paste, locale, lookups, writes, words, store, document, keydown } = await open({ ui_lang: lang, list });
    assert.equal(locale(), lang ?? 'en');
    assert.equal(document.activeElement, get('input'));
    assert.equal(id('lex-reader').textContent, messages.readerTitle[i]);
    const source = 'Trees glow.\nLantern glows! Lantern. Hill.';
    await paste(source);
    assert.equal(get('text').textContent, source);
    assert.equal(words().filter(node => node.tabIndex === 0).length, 1);
    assert.ok(words()[0].classList.contains('learning'));
    assert.ok(words()[1].classList.contains('mastered'));
    assert.ok(words()[2].classList.contains('fresh'));
    assert.ok(words()[3].classList.contains('mastered'));
    assert.ok(words()[5].classList.contains('archived'));
    assert.deepEqual(store.saved().counts, { words: 6, fresh: 1, hits: 2, learning: 1, mastered: 1, archived: 1 });
    assert.deepEqual(lookups, []);
    await words()[0].click();
    assert.equal(get('state').textContent, messages.learning[i]);
    assert.equal(get('meaning').textContent, list[1].definition);
    assert.equal(get('add').hidden, true);
    await words()[2].click();
    assert.deepEqual(lookups, [{ word: 'lantern' }]);
    assert.equal(get('state').textContent, messages.readerFresh[i]);
    assert.equal(get('meaning').textContent, 'lantern\nn. a portable light');
    assert.equal(get('add').textContent, messages.readerAdd[i]);
    assert.equal(get('add').disabled, false);
    assert.deepEqual(writes, []);
    await get('add').click();
    await get('add').click();
    assert.deepEqual(writes, [{ word: 'lantern', definition: 'lantern\nn. a portable light', sentence: 'Lantern glows!' }]);
    assert.equal(get('state').textContent, messages.readerAdded[i]);
    assert.equal(get('add').hidden, true);
    assert.ok([2, 4].every(n => words()[n].classList.contains('learning')));
    assert.deepEqual(store.saved().added, ['lantern']);
    assert.deepEqual(store.saved().looked, ['trees', 'lantern']);
    assert.equal(store.saved().counts.fresh, 0);
    assert.equal(store.saved().counts.learning, 2);
    list.at(-1).stage = 8;
    keydown('Escape');
    await flush();
    assert.equal(document.activeElement, id('lex-reader'));
    assert.equal(id('view-lexicon').hidden, false);
    assert.match(id('lex-list').textContent, /lantern/i);
    await id('lex-reader').click();
    assert.equal(document.activeElement, words()[2]);
    assert.equal(get('card').hidden, true);
    assert.ok(words()[4].classList.contains('mastered'));
    assert.equal(store.saved().counts.mastered, 2);
    assert.equal(lookups.length, 1);
  });
}

test('article reader · UTF-8 file, paging, scrolling, exact bookmark and counters survive a new webview', async () => {
  const source = 'Leaf '.repeat(pageSize) + '\nOne lantern. Another lantern!';
  const first = await open();
  await first.load(file('\uFEFF' + source));
  assert.equal(first.get('input').value, source);
  assert.equal(first.store.saved(), null);
  await first.get('start').click();
  const page1 = first.get('text').textContent;
  assert.equal(first.words().length, pageSize);
  await first.get('next').click();
  assert.equal(page1 + first.get('text').textContent, source);
  assert.equal(first.get('progress').textContent, 'Page 2 of 2');
  await first.words()[3].click();
  await first.get('add').click();
  assert.equal(first.writes[0].sentence, 'Another lantern!');
  first.get('text').scrollTop = 57;
  first.get('text').onscroll();
  first.window.dispatchEvent({ type: 'pagehide' });
  const before = first.store.saved();
  assert.equal(before.index, pageSize + 3);
  assert.equal(before.scroll, 57);
  const second = await open({ store: first.store, list: first.list });
  assert.equal(second.get('progress').textContent, 'Page 2 of 2');
  assert.equal(second.get('text').scrollTop, 57);
  assert.equal(second.document.activeElement, second.words()[3]);
  assert.match(second.get('stats').textContent, /Looked up 1 · Added 1/);
  assert.deepEqual(second.store.saved(), before);
  assert.deepEqual(second.lookups, []);
  await second.get('finish').click();
  assert.equal(second.store.saved().finished, true);
  await second.get('finish').click();
  assert.equal(second.get('progress').textContent, 'Page 1 of 2');
  assert.equal(second.store.saved().finished, false);
  assert.equal(second.store.saved().scroll, 0);
  assert.equal(second.get('prev').disabled, true);
});

test('article reader · offline miss supports a manual gloss, failed saves retry and a double click saves only once', async () => {
  const pending = deferred();
  let attempts = 0;
  const { get, paste, words, store, keydown, id } = await open({ handlers: {
    reading_lookup: () => { throw 'dictionaryMiss'; },
    add_reading_word: ({ word, definition, sentence }) => {
      attempts++;
      assert.equal(word, 'moon');
      assert.equal(definition, 'a natural satellite');
      assert.equal(sentence, 'Moon shines.');
      if (attempts === 1) throw 'readerSaveFailed';
      return pending.promise;
    },
  } });
  paste('Moon shines. Moon.');
  await words()[0].click();
  assert.equal(get('meaning').textContent, messages.dictionaryMiss[0]);
  assert.equal(get('manual').hidden, false);
  assert.equal(get('add').disabled, true);
  get('manual').value = ' a natural satellite ';
  get('manual').oninput();
  await get('add').click();
  assert.equal(get('warning').textContent, messages.readerSaveFailed[0]);
  assert.deepEqual(store.saved().added, []);
  assert.equal(store.saved().counts.fresh, 2);
  const saving = get('add').click();
  await get('add').click();
  await words()[1].click();
  keydown('Escape');
  assert.equal(id('view-reader').hidden, false);
  assert.equal(attempts, 2);
  pending.resolve({ entry: entry('moon', 0, false, 'a natural satellite'), added: true });
  await saving;
  assert.equal(get('warning').textContent, '');
  assert.equal(store.saved().counts.fresh, 1);
  assert.deepEqual(store.saved().added, ['moon']);
  assert.deepEqual(store.saved().looked, []);
  assert.equal(get('add').hidden, true);
});

test('article reader · stale lookups cannot change a newer selection or the replacement article', async () => {
  const first = deferred(), last = deferred();
  const { get, words, paste, store } = await open({ handlers: {
    reading_lookup: ({ word }) => word === 'one' ? first.promise : word === 'two' ? 'second' : last.promise,
  } });
  paste('One two three.');
  const old = words()[0].click();
  assert.equal(get('add').hidden, true);
  await words()[1].click();
  first.resolve('first');
  await old;
  assert.equal(get('word').textContent, 'two');
  assert.equal(get('meaning').textContent, 'second');
  assert.deepEqual(store.saved().looked, ['two']);
  const late = words()[2].click();
  await get('new').click();
  paste('Replacement.');
  last.resolve('third');
  await late;
  assert.equal(get('card').hidden, true);
  assert.equal(get('text').textContent, 'Replacement.');
  assert.deepEqual(store.saved().looked, []);
});

test('article reader · invalid input and late files preserve the saved article, clearing needs confirmation', async () => {
  const { get, words, paste, load, store, keydown } = await open();
  paste('Previous text.');
  await words()[1].click();
  const saved = store.saved();
  await get('new').click();
  paste('中文 123');
  assert.equal(get('warning').textContent, messages.readerInvalid[0]);
  await load(file(new Uint8Array([0xfe, 0xff, 0x01])));
  assert.equal(get('warning').textContent, messages.readerInvalid[0]);
  await load(file('text\0binary'));
  assert.equal(get('input').value, '中文 123');
  await load({ size: limit + 1 });
  assert.equal(get('warning').textContent, messages.readerTooLarge[0]);
  paste('a ' + '🌳'.repeat(limit / 4));
  assert.equal(get('warning').textContent, messages.readerTooLarge[0]);
  assert.deepEqual(store.saved(), saved);
  const pending = deferred();
  const loading = load({ size: 20, arrayBuffer: () => pending.promise });
  assert.equal(get('start').disabled, true);
  keydown('Escape');
  pending.resolve(new TextEncoder().encode('Belated upload').buffer);
  await loading;
  assert.equal(get('input').value, '');
  assert.equal(get('text').textContent, saved.text);
  assert.deepEqual(store.saved(), saved);
  await get('clear').click();
  assert.equal(get('clear').textContent, messages.readerConfirm[0]);
  assert.deepEqual(store.saved(), saved);
  await get('clear').click();
  assert.equal(store.saved(), null);
  assert.equal(get('editor').hidden, false);
  assert.equal(words().length, 0);
});

test('article reader · damaged data, unavailable storage and literal markup are safe', async () => {
  const store = storage();
  store.setItem(key, '{bad json');
  const { get, words, paste } = await open({ store, handlers: { reading_lookup: () => '<b>a meaning</b>' } });
  assert.equal(get('warning').textContent, messages.readerRestoreFailed[0]);
  const original = store.setItem;
  store.setItem = () => { throw Error('quota'); };
  const source = '<b>Light</b> & a table.';
  paste(source);
  assert.equal(get('warning').textContent, messages.readerStorageFailed[0]);
  assert.equal(get('text').textContent, source);
  assert.ok(words().every(node => node.tagName === 'BUTTON'));
  store.setItem = original;
  await words()[1].click();
  assert.equal(get('meaning').textContent, '<b>a meaning</b>');
  assert.equal(get('meaning').children.length, 0);
  assert.equal(get('warning').textContent, '');
  assert.equal(store.saved().text, source);
});

test('article reader · roving focus, Escape and retry after the wordbook fails to reload', async () => {
  let reads = 0;
  const { id, document, get, words, paste, keydown, lookups } = await open({ handlers: {
    lexicon_list: () => {
      if (++reads === 2) throw Error('read');
      return [];
    },
  } });
  paste('Left right.');
  const direction = key => document.activeElement.onkeydown({ key, preventDefault() {} });
  direction('ArrowLeft');
  assert.equal(document.activeElement, words()[0]);
  direction('ArrowRight');
  direction('ArrowRight');
  assert.equal(document.activeElement, words()[1]);
  assert.equal(words()[0].tabIndex, -1);
  keydown('Enter');
  await flush();
  assert.deepEqual(lookups, [{ word: 'right' }]);
  keydown('Escape');
  await flush();
  assert.equal(get('warning').textContent, messages.sentenceReturnFailed[0]);
  assert.equal(document.activeElement, get('back'));
  keydown('Escape');
  await flush();
  assert.equal(document.activeElement, id('lex-reader'));
});

test('article reader · an intervening save reuses the existing card without claiming a new word', async () => {
  const { get, words, paste, store } = await open({ handlers: {
    add_reading_word: () => ({ added: false, entry: entry('light', 8, false, 'saved definition') }),
  } });
  paste('Light lights.');
  await words()[0].click();
  await get('add').click();
  assert.equal(get('state').textContent, messages.mastered[0]);
  assert.equal(get('meaning').textContent, 'saved definition');
  assert.equal(get('add').hidden, true);
  assert.deepEqual(store.saved().added, []);
  assert.equal(store.saved().counts.mastered, 1);
  assert.equal(store.saved().counts.hits, 0);
});

test('article reader · switching to Settings during a save keeps the confirmed count on return', async () => {
  const pending = deferred();
  const { id, store, get, words, paste, list } = await open({ handlers: { add_reading_word: () => pending.promise } });
  paste('A lantern shines.');
  await words()[1].click();
  const saving = get('add').click();
  await id('btn-settings').click();
  assert.equal(id('view-reader').hidden, true);
  list.push(entry('lantern'));
  pending.resolve({ entry: list[0], added: true });
  await saving;
  assert.deepEqual(store.saved().added, ['lantern']);
  assert.equal(store.saved().counts.learning, 1);
  await id('btn-book').click();
  await id('lex-reader').click();
  assert.equal(get('card').hidden, true);
  assert.match(get('stats').textContent, /Added 1/);
  assert.equal(get('new').disabled, false);
});

test('article reader · reopening during a pending write cannot replace its article or resubmit', async () => {
  const pending = deferred();
  const { id, store, get, words, paste } = await open({ handlers: { add_reading_word: () => pending.promise } });
  paste('Try again.');
  await words()[0].click();
  const saving = get('add').click();
  await id('btn-settings').click();
  await id('btn-book').click();
  await id('lex-reader').click();
  assert.equal(get('new').disabled, true);
  await get('new').click();
  assert.equal(get('editor').hidden, true);
  assert.equal(get('card').hidden, true);
  pending.resolve({ entry: entry('try'), added: true });
  await saving;
  assert.equal(get('new').disabled, false);
  assert.ok(words()[0].classList.contains('learning'));
  assert.deepEqual(store.saved().added, ['try']);
  assert.equal(get('text').textContent, 'Try again.');
});
