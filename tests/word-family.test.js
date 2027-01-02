const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');
const { buildFamilies, status, eligible } = require('../ui/lib/word-family.js');
const { roots } = require('../ui/lib/root-analysis.js');
const messages = require('../ui/lib/messages.js');
const future = Math.floor(Date.now() / 1000) + 86400;
function entry(word, extra = {}) {
  return { word, added: 54, reviews: 2, due: future, stage: 2, encounters: 1, last_seen: 54,
    archived: false, gloss: 'sample', definition: 'synthetic definition', sightings: [], tags: [], note: '', ...extra };
}

async function open(book = [], { lang, list, insert, schedule } = {}) {
  const inserts = [], writes = [];
  const app = await start('index', { ui_lang: lang }, {
    lexicon_list: list || (() => structuredClone(book)),
    add_reading_word(data) {
      inserts.push(structuredClone(data));
      if (insert) return insert(data);
      const { word, definition, sentence } = data;
      const card = entry(word, { stage: 0, reviews: 0, gloss: definition, definition, sightings: [{ sentence }] });
      book.push(card);
      return { added: true, entry: structuredClone(card) };
    },
    queue_writing_miss({ marker }) {
      writes.push(structuredClone(marker));
      if (schedule) return schedule(marker);
      const card = book.find(item => item.word === marker.word);
      card.due = 100;
      return { ...marker, due: 100 };
    },
    echo_today() {
      const cards = book.filter(e => !e.archived && e.stage < 8 && e.due <= 100);
      return {
        as_of: Math.floor(Date.now() / 1000), next_due: null, ready_count: cards.length,
        items: cards.map(({ word, due }) => ({ word, due, interval_days: 1 })),
        round: { progress: { today_reviewed: 0, daily_goal: 15, current_streak: 0 },
          cards: cards.map(e => ({ ...e, preview: { again: 1, hard: 2, good: 3, easy: 4 } })) },
      };
    },
  });
  await app.id('btn-book').click();
  const get = id => app.id('families-' + id);
  const root = name => get('list').children.find(button => button.dataset.root === name);
  const node = word => get('tree').querySelectorAll('.family-node').find(item => item.dataset.word === word);
  const control = (word, cls) => node(word).querySelector('.family-' + cls);
  const search = query => { get('search').value = query; get('search').oninput(); };
  const savedOnly = () => { get('saved').checked = true; get('saved').onchange(); };
  assert.equal(app.id('view-lexicon').hidden, false);
  app.id('lex-families').click();
  return { ...app, get, root, node, control, search, savedOnly, inserts, writes };
}

test('families · every listed word has a reachable node, a localized gloss and a matching example', () => {
  const families = buildFamilies([]);
  const all = new Set();
  assert.equal(families.length, 28);
  for (const { nodes, branches } of families) {
    const seen = new Set();
    function visit({ card, children }) {
      const { word, gloss, example } = card;
      assert.ok(!seen.has(word), word);
      seen.add(word);
      all.add(word);
      assert.equal(status(card), 'familyNew');
      assert.equal(eligible(card), true);
      assert.match(messages[example][0], new RegExp('\\b' + word + '\\b', 'i'));
      for (const key of [gloss, example]) {
        assert.equal(messages[key].length, 3);
        for (const line of messages[key].slice(1)) assert.match(line, /\p{Script=Han}/u);
      }
      children.forEach(visit);
    }
    branches.forEach(visit);
    assert.deepEqual(seen, new Set(nodes.keys()));
  }
  assert.deepEqual(all, new Set(roots.flatMap(item => item.words.map(split => split.replaceAll('+', '')))));
  assert.equal(all.size, 276);
});

test('families · stem variants, teaching steps, multi-root membership and exact inflections', () => {
  const families = buildFamilies([entry(' Exported '), entry('exported'), entry('sport'), entry('important'),
    entry('writer', { due: NaN }), entry('happiness', { stage: 8 })]);
  const node = (id, word) => families.find(f => f.id === id).nodes.get(word);
  const children = (id, word) => node(id, word).children.map(n => n.card.word);
  assert.deepEqual(children('happy', 'unhappy'), ['unhappiness', 'unhappily']);
  assert.deepEqual(children('dict', 'predictable'), ['unpredictable']);
  assert.deepEqual(children('port', 'export'), ['exporter', 'exportation', 'exported']);
  assert.equal(node('port', 'exported').card.base, 'export');
  assert.equal(node('port', 'sport'), undefined);
  assert.equal(node('port', 'important'), undefined);
  assert.equal(eligible(node('write', 'writer').card), false);
  assert.equal(status(node('happy', 'happiness').card), 'mastered');
  assert.equal(node('graph', 'biography').card, node('bio', 'biography').card);
  assert.ok(children('aud', 'audio').includes('audiovisual'));
  assert.ok(children('vis', 'visual').includes('audiovisual'));
});

for (const [i, lang] of [undefined, 'zh-CN', 'zh-TW'].entries()) {
  test('families · ' + (lang || 'default English') + ' · search, expand, see an example, queue one and a family, review', async () => {
    const book = [];
    const a = await open(book, { lang });
    assert.equal(a.locale(), lang ?? 'en');
    assert.equal(a.id('lex-families').textContent, messages.familyTitle[i]);
    assert.equal(a.id('view-families').hidden, false);
    assert.equal(a.get('list').children.length, 28);
    assert.equal(a.document.activeElement, a.get('search'));
    a.search('xyz');
    assert.equal(a.get('empty').hidden, false);
    a.search('  UNHAPPINESS ');
    assert.equal(a.get('list').children.length, 1);
    a.root('happy').click();
    assert.equal(a.get('detail').hidden, false);
    const toggle = a.control('unhappy', 'toggle');
    toggle.click();
    assert.equal(a.node('unhappiness').parent.hidden, true);
    toggle.click();
    assert.equal(a.node('unhappiness').parent.hidden, false);
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(a.control('unhappiness', 'state').textContent, messages.familyNew[i]);
    a.control('unhappiness', 'show').click();
    const panel = a.control('unhappiness', 'example');
    assert.equal(panel.hidden, false);
    assert.ok(panel.textContent.includes(messages.familyExampleUnhappiness[0]));
    assert.ok(panel.textContent.includes(messages.familyExampleUnhappiness[i]));
    assert.ok(panel.textContent.includes(messages.familyGlossUnhappiness[i]));
    await a.control('unhappiness', 'add').click();
    assert.deepEqual(a.inserts, [{ word: 'unhappiness', sentence: messages.familyExampleUnhappiness[0],
      definition: messages.familyGlossUnhappiness[i] }]);
    assert.deepEqual(a.writes, [{ word: 'unhappiness', added: 54, due: future, reviews: 0 }]);
    assert.ok(a.control('unhappiness', 'state').textContent.includes(messages.storyDue[i]));
    assert.equal(a.control('unhappiness', 'example').hidden, false);
    a.control('unhappy', 'toggle').click();
    assert.equal(a.get('add').textContent, messages.familyBatch[i].replace('{count}', 5).replace('{fresh}', 5));
    await a.get('add').click();
    await a.get('add').click();
    assert.equal(a.get('add').disabled, true);
    assert.equal(a.inserts.length, 6);
    assert.equal(a.writes.length, 6);
    assert.equal(new Set(a.writes.map(m => m.word)).size, 6);
    assert.ok(book.every(e => e.due === 100 && e.reviews === 0 && e.stage === 0));
    await a.get('queue').click();
    assert.equal(a.id('rv-title').textContent, messages.queueTitle[i]);
    await a.id('queue-start').click();
    await a.id('rv-show').click();
    assert.equal(a.id('rv-word').textContent, 'unhappiness');
  });
}

test('families · saved-only batch protects mastered, archived and due cards, including collapsed branches', async () => {
  const book = [entry('help'), entry('helpful', { stage: 8 }), entry('helpless', { archived: true }),
    entry('helper', { due: 100 }), entry('helpfulness'), entry('helps', { sightings: [{ sentence: 'It helps me.' }] })];
  const a = await open(book);
  a.root('help').click();
  a.savedOnly();
  assert.equal(a.control('helpful', 'state').textContent, 'Mastered');
  assert.equal(a.control('helpless', 'state').textContent, 'Archived');
  assert.equal(a.control('helper', 'state').textContent, 'Learning · Due now');
  assert.equal(a.control('help', 'state').textContent, 'Learning');
  for (const word of ['helpful', 'helpless', 'helper']) {
    assert.equal(a.control(word, 'add').disabled, true);
    await a.control(word, 'add').click();
  }
  a.control('helps', 'show').click();
  assert.match(a.control('helps', 'example').textContent, /It helps me.*Base form · help/);
  a.control('helpful', 'toggle').click();
  assert.equal(a.get('add').textContent, 'Queue family (3 total · 0 new)');
  await a.get('add').click();
  assert.deepEqual(a.writes.map(m => m.word), ['help', 'helpfulness', 'helps']);
  assert.deepEqual(a.inserts, []);
  assert.equal(a.get('add').disabled, true);
  assert.equal(a.node('helpfulness').parent.hidden, true);
  assert.ok(book.every(e => e.reviews === 2));
});

test('families · dual roots share updates, search and keyboard return preserve focus', async () => {
  const a = await open([entry('biography')]);
  a.search('biography');
  assert.equal(a.get('list').children.length, 2);
  a.root('bio').click();
  await a.control('biography', 'add').click();
  a.get('all').click();
  assert.equal(a.document.activeElement, a.root('bio'));
  a.root('graph').click();
  assert.equal(a.control('biography', 'add').disabled, true);
  assert.equal(a.control('biography', 'state').textContent, 'Learning · Due now');
  a.keydown('Escape');
  await flush();
  assert.equal(a.document.activeElement, a.id('lex-families'));
  a.id('lex-families').click();
  a.root('bio').click();
  assert.equal(a.control('biography', 'add').disabled, true);
  assert.equal(a.writes.length, 1);
});

test('families · locked batch, changed schedule, invalid receipt and partial retry', async () => {
  let release, attempt = 0;
  const a = await open([entry('read'), entry('reader'), entry('unread')], {
    schedule(marker) {
      if (marker.word === 'read') return new Promise(resolve => { release = () => resolve({ ...marker, due: 99 }); });
      if (marker.word === 'reader') throw 'writingChanged';
      if (!attempt++) return { ...marker, reviews: 17, due: 10 };
      return { ...marker, due: 99 };
    },
  });
  a.root('read').click();
  a.savedOnly();
  const pending = a.get('add').click();
  a.get('add').click();
  a.get('all').click();
  a.keydown('Escape');
  assert.equal(a.get('back').disabled, true);
  assert.equal(a.writes.length, 1);
  release();
  await pending;
  assert.equal(a.get('status').textContent, 'Added 1 · Failed 1 · Changed 1');
  assert.equal(a.control('reader', 'state').textContent, messages.storyChanged[0]);
  await a.get('add').click();
  assert.deepEqual(a.writes.map(m => m.word), ['read', 'reader', 'unread', 'unread']);
  assert.equal(a.get('add').disabled, true);
});

test('families · failed scheduling retains the inserted card and failed return can retry', async () => {
  let offline = false, attempt = 0;
  const book = [];
  const a = await open(book, {
    list() { if (offline) throw new Error('offline'); return structuredClone(book); },
    schedule(marker) {
      if (!attempt++) throw 'writingQueueFailed';
      return { ...marker, due: 10 };
    },
  });
  a.root('write').click();
  await a.control('writer', 'add').click();
  assert.equal(a.control('writer', 'error').textContent, messages.familyRetrySaved[0]);
  await a.control('writer', 'add').click();
  assert.equal(a.inserts.length, 1);
  assert.equal(a.writes.length, 2);
  assert.equal(a.control('writer', 'add').disabled, true);
  offline = true;
  await a.get('back').click();
  assert.equal(a.get('error').textContent, messages.sentenceReturnFailed[0]);
  offline = false;
  await a.get('back').click();
  assert.equal(a.id('view-lexicon').hidden, false);
});

test('families · concurrent insert cannot retime a newly reviewed word from an old tree', async () => {
  const book = [];
  const a = await open(book, {
    insert({ word }) {
      const current = entry(word, { added: 700, reviews: 4, due: future + 600 });
      book.push(current);
      return { added: false, entry: structuredClone(current) };
    },
  });
  a.root('play').click();
  await a.control('replay', 'add').click();
  assert.deepEqual(a.writes, []);
  assert.equal(a.control('replay', 'state').textContent, messages.storyChanged[0]);
  assert.equal(a.control('replay', 'add').disabled, true);
  await a.get('back').click();
  a.id('lex-families').click();
  a.root('play').click();
  await a.control('replay', 'add').click();
  assert.equal(a.inserts.length, 1);
  assert.deepEqual(a.writes, [{ word: 'replay', added: 700, reviews: 4, due: future + 600 }]);
});

test('families · wrong insert receipt never queues another word and navigation stops an unfinished batch', async () => {
  let release;
  const a = await open([], {
    insert({ word }) {
      if (word === 'writer') return { added: true, entry: entry('reader') };
      return new Promise(resolve => {
        release = () => resolve({ added: true, entry: entry(word, { stage: 0, reviews: 0 }) });
      });
    },
  });
  a.root('write').click();
  await a.control('writer', 'add').click();
  assert.equal(a.control('writer', 'error').textContent, messages.familyFailed[0]);
  const pending = a.get('add').click();
  a.keydown('1', { metaKey: true });
  assert.equal(a.id('view-families').hidden, true);
  release();
  await pending;
  assert.deepEqual(a.writes, []);
  assert.deepEqual(a.inserts.map(data => data.word), ['writer', 'write']);
});
