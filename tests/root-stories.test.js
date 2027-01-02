const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const { roots, analyze, indexBook } = require('../ui/lib/root-analysis.js');
const messages = require('../ui/lib/messages.js');
const key = 'glance.rootStories.v1';
const future = Math.floor(Date.now() / 1000) + 86400;
const card = (word, extra = {}) => ({
  word, added: 100, reviews: 2, due: future, stage: 2, encounters: 1, last_seen: 100,
  definition: 'synthetic definition', gloss: 'sample', note: 'sample note', sightings: [], tags: [], ...extra,
});

function storage() {
  const values = new Map();
  return {
    getItem: k => values.get(k) ?? null,
    setItem(k, v) { values.set(k, v); },
  };
}

async function open(book, { lang, localStorage = storage(), save, list } = {}) {
  const writes = [];
  const app = await start('index', { ui_lang: lang }, {
    lexicon_list: list || (() => structuredClone(book)),
    queue_writing_miss({ marker }) {
      writes.push(structuredClone(marker));
      if (save) return save(marker);
      const entry = book.find(e => e.word === marker.word);
      entry.due = 150;
      return { ...marker, due: entry.due };
    },
    echo_today() {
      const cards = book.filter(e => !e.archived && e.stage < 8 && e.due <= 150);
      return {
        as_of: Math.floor(Date.now() / 1000), next_due: null, ready_count: cards.length,
        items: cards.map(({ word, due }) => ({ word, due, interval_days: 1 })),
        round: { progress: { today_reviewed: 0, daily_goal: 15, current_streak: 0 },
          cards: cards.map(e => ({ ...e, preview: { again: 1, hard: 2, good: 3, easy: 4 } })) },
      };
    },
  }, undefined, undefined, { localStorage });
  await app.id('btn-book').click();
  assert.equal(app.id('view-lexicon').hidden, false);
  const get = id => app.id('stories-' + id);
  const root = id => get('list').children.find(button => button.dataset.root === id);
  const item = word => app.id('lex-list').children.find(node => node.dataset.word === word);
  const words = () => get('words').children.map(button => button.firstElementChild.textContent);
  return { ...app, get, root, item, words, writes };
}

test('stories · all splits reconstruct the word with localized meanings and memory tips', () => {
  const words = new Set();
  assert.equal(roots.length, 28);
  for (const root of roots) {
    assert.equal(messages[root.hint].length, 3);
    for (const split of root.words) {
      const word = split.replaceAll('+', '');
      assert.ok(!words.has(word), word);
      words.add(word);
      const result = analyze(word);
      assert.ok(result.ids.includes(root.id), split);
      assert.equal(result.parts.map(part => part.text).join(''), word);
      for (const part of result.parts) assert.equal(messages[part.meaning].length, 3, split);
    }
  }
  assert.equal(words.size, 276);
  assert.equal(analyze(' Transported ').split, 'trans+port+ed');
  assert.equal(analyze('unhappiness').split, 'un+happi+ness');
  assert.deepEqual(analyze('descriptions').ids, ['scrib']);
  assert.deepEqual(analyze('biography').ids, ['bio', 'graph']);
  assert.equal(analyze('invisible').parts[0].meaning, 'partNon');
  assert.equal(analyze('inspect').parts[0].meaning, 'storyIn');
  for (const word of ['sport', 'important', 'transport hub', 'kindle', 'constructor', '']) {
    assert.equal(analyze(word), null, word);
  }
});

test('stories · cache restores splits only, rejects forged boundaries and refreshes membership', () => {
  const local = storage();
  local.setItem(key, JSON.stringify(['s+port', 'tran+sport', 'port+xyz', null]));
  const first = indexBook([card('sport'), card('transport'), card('EXPORT'), card('export')], local);
  assert.equal(first.groups.get('port').length, 2);
  assert.deepEqual(JSON.parse(local.getItem(key)), ['trans+port', 'ex+port']);
  const second = indexBook([card('transport', { due: 42 }), card('export', { archived: true }), card('import')], local);
  assert.equal(second.cards.get('transport').entry.due, 42);
  assert.deepEqual([...second.cards.keys()], ['transport', 'import']);
  assert.deepEqual(JSON.parse(local.getItem(key)), ['trans+port', 'im+port']);
  local.setItem(key, '{');
  assert.equal(indexBook([card('inspect')], local).cards.get('inspect').split, 'in+spect');
});

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test('stories · ' + (lang || 'default English') + ' · browse, open a word, queue its family and review', async () => {
    const book = [card('transport'), card('import'), card('export'), card('sport'),
      card('support', { archived: true }), card('portable', { stage: 8 })];
    const localStorage = storage();
    const a = await open(book, { lang, localStorage });
    assert.equal(a.locale(), lang ?? 'en');
    const entry = a.id('lex-stories');
    assert.equal(entry.hidden, false);
    assert.equal(entry.textContent, messages.storyTitle[i]);
    entry.click();
    assert.equal(a.id('view-stories').hidden, false);
    assert.equal(a.get('list').children.length, roots.length);
    assert.ok(a.root('port').textContent.includes(messages.partPort[i]));
    a.root('port').click();
    assert.deepEqual(a.words(), ['transport', 'import', 'export', 'portable']);
    assert.equal(a.get('tip').textContent, messages.storyPort[i]);
    a.get('words').firstElementChild.click();
    assert.equal(a.get('heading').textContent, 'transport');
    assert.deepEqual(a.words(), ['import', 'export', 'portable']);
    assert.equal(a.get('add').textContent, messages.storyAdd[i].replace('{count}', 2));
    await a.get('add').click();
    await a.get('add').click();
    assert.deepEqual(a.writes, ['import', 'export'].map(word => ({ word, added: 100, reviews: 2, due: future })));
    assert.equal(a.get('add').disabled, true);
    assert.equal(book[0].due, future);
    assert.equal(a.get('status').textContent, messages.storyResult[i]
      .replace('{added}', 2).replace('{failed}', 0).replace('{changed}', 0));
    assert.ok(localStorage.getItem(key).includes('trans+port'));
    const b = await open(book, { lang, localStorage });
    b.id('lex-stories').click();
    b.root('port').click();
    assert.equal(b.get('add').textContent, messages.storyAdd[i].replace('{count}', 1));
    await b.get('queue').click();
    assert.equal(b.id('rv-title').textContent, messages.queueTitle[i]);
    await b.id('queue-start').click();
    await b.id('rv-show').click();
    assert.equal(b.id('rv-word').textContent, 'import');
    assert.deepEqual(b.writes, []);
  });
}

test('stories · word details switch between two roots and return to the unsaved editor', async () => {
  const a = await open([card('biography'), card('biology'), card('photograph'), card('sport')]);
  const row = a.item('biography');
  row.click();
  const note = row.querySelector('.e-note');
  note.value = 'synthetic draft';
  note.oninput();
  const entry = row.querySelector('.e-story');
  assert.equal(entry.textContent, 'Etymology card');
  entry.click();
  assert.equal(a.id('view-stories').hidden, false);
  assert.equal(a.get('tip').textContent, messages.storyBio[0]);
  assert.deepEqual(a.words(), ['biology']);
  const parts = a.get('split').querySelectorAll('.piece');
  assert.deepEqual(parts.map(p => p.firstElementChild.textContent), ['bio', 'graph', 'y']);
  parts[1].click();
  assert.deepEqual(a.words(), ['photograph']);
  assert.equal(a.get('tip').textContent, messages.storyGraph[0]);
  a.keydown('Escape');
  await flush();
  assert.equal(a.id('view-lexicon').hidden, false);
  assert.equal(a.document.activeElement, a.item('biography').querySelector('.e-story'));
  assert.equal(a.item('biography').querySelector('.e-note').value, 'synthetic draft');
  a.item('sport').click();
  a.item('sport').querySelector('.e-story').click();
  assert.equal(a.get('unknown').hidden, false);
  assert.equal(a.get('family').hidden, true);
  a.get('all').click();
  assert.ok(a.root('port'));
  assert.equal(a.get('index').hidden, false);
});

test('stories · changed relative refreshes its marker after returning to the word editor', async () => {
  const book = [card('transport'), card('import'), card('export')];
  const a = await open(book, {
    save(marker) {
      const entry = book.find(e => e.word === marker.word);
      if (entry.archived || marker.reviews !== entry.reviews || marker.due !== entry.due) throw 'writingChanged';
      entry.due = 150;
      return { ...marker, due: entry.due };
    },
  });
  const row = a.item('transport');
  row.click();
  const note = row.querySelector('.e-note');
  note.value = 'keep this draft';
  note.oninput();
  row.querySelector('.e-story').click();
  // The native book changes while the story still has the old snapshot.
  book[0].gloss = 'updated definition';
  book[0].tags = ['updated'];
  book[1].reviews++;
  book[1].due += 600;
  book[2].archived = true;
  await a.get('add').click();
  assert.equal(a.get('status').textContent, 'Added 0 · Failed 0 · Changed 2');
  await a.get('back').click();
  const reopened = a.item('transport');
  assert.equal(reopened.querySelector('.e-note').value, 'keep this draft');
  assert.equal(reopened.querySelector('.e-gloss').value, 'updated definition');
  assert.equal(reopened.querySelector('.e-tags').value, 'updated');
  assert.equal(a.document.activeElement, reopened.querySelector('.e-story'));
  reopened.querySelector('.e-story').click();
  assert.deepEqual(a.words(), ['import']);
  await a.get('add').click();
  assert.equal(a.writes.length, 3);
  assert.deepEqual(a.writes[2], { word: 'import', added: 100, reviews: 3, due: future + 600 });
  assert.equal(a.get('status').textContent, 'Added 1 · Failed 0 · Changed 0');
});

test('stories · changed relative keeps Back retryable after a failed refresh', async () => {
  const book = [card('transport'), card('import')];
  let offline = false;
  const a = await open(book, {
    list() { if (offline) throw new Error('offline'); return structuredClone(book); },
    save() { throw 'writingChanged'; },
  });
  a.item('transport').click();
  a.item('transport').querySelector('.e-story').click();
  book.pop();
  await a.get('add').click();
  offline = true;
  await a.get('back').click();
  assert.equal(a.id('view-stories').hidden, false);
  assert.equal(a.get('error').textContent, messages.sentenceReturnFailed[0]);
  assert.equal(a.get('back').disabled, false);
  offline = false;
  a.keydown('Escape');
  await flush();
  assert.equal(a.id('view-lexicon').hidden, false);
  a.item('transport').querySelector('.e-story').click();
  assert.deepEqual(a.words(), []);
  assert.equal(a.get('add').disabled, true);
  assert.equal(a.writes.length, 1);
});

test('stories · changed relative refresh never transfers a draft to a re-added word', async () => {
  const book = [card('transport'), card('import')];
  const a = await open(book, { save() { throw 'writingChanged'; } });
  const old = a.item('transport');
  old.click();
  const note = old.querySelector('.e-note');
  note.value = 'draft for the old occurrence';
  note.oninput();
  old.querySelector('.e-story').click();
  book[0] = card('transport', { added: 300, note: 'replacement note' });
  await a.get('add').click();
  await a.get('back').click();
  assert.equal(a.document.activeElement, a.id('lex-stories'));
  const replacement = a.item('transport');
  assert.equal(replacement.classList.contains('open'), false);
  replacement.click();
  assert.equal(replacement.querySelector('.e-note').value, 'replacement note');
});

test('stories · complete catalog works offline without a book or writable cache', async () => {
  const a = await open([], { localStorage: { getItem() { throw new Error(); }, setItem() { throw new Error(); } } });
  a.id('lex-stories').click();
  assert.equal(a.get('cache').textContent, messages.storyNoCache[0]);
  for (const item of roots) {
    a.root(item.id).click();
    assert.equal(a.get('tip').textContent, messages[item.hint][0]);
    assert.equal(a.get('empty').hidden, false);
    assert.equal(a.get('add').disabled, true);
    a.get('all').click();
  }
  await a.get('back').click();
  assert.equal(a.document.activeElement, a.id('lex-stories'));
  assert.deepEqual(a.writes, []);
});

test('stories · root-level batch locks navigation, skips protected cards and retries only unconfirmed writes', async () => {
  let release, attempt = 0;
  const a = await open([card('read'), card('reader'), card('unread'), card('reread', { due: 99 }),
    card('readable', { stage: 8 }), card('misread', { archived: true })], {
    save(marker) {
      if (marker.word === 'read') return new Promise(resolve => { release = () => resolve({ ...marker, due: 100 }); });
      if (marker.word === 'reader') throw 'writingChanged';
      if (!attempt++) return { ...marker, reviews: 77, due: 100 };
      return { ...marker, due: 100 };
    },
  });
  a.id('lex-stories').click();
  a.root('read').click();
  const pending = a.get('add').click();
  a.get('add').click();
  a.keydown('Escape');
  assert.equal(a.id('view-stories').hidden, false);
  assert.equal(a.get('add').disabled, true);
  assert.equal(a.writes.length, 1);
  release();
  await pending;
  assert.equal(a.get('status').textContent, 'Added 1 · Failed 1 · Changed 1');
  assert.equal(a.get('add').textContent, 'Retry adding (1)');
  await a.get('add').click();
  assert.equal(a.get('add').disabled, true);
  assert.deepEqual(a.writes.map(m => m.word), ['read', 'reader', 'unread', 'unread']);
});
