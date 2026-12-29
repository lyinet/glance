const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, read } = require('./ui-harness.js');
const { locales } = require('../ui/lib/i18n.js');
const messages = require('../ui/lib/messages.js');

test('a local completion publishes the exact text, source and actions in one event in each locale', async () => {
  for (const [column, ui_lang] of locales.entries()) {
    const { id, emit, renderFrame } = await start('index', { ui_lang });
    const tr = id('translation');
    const text = '  東京\n' + '語'.repeat(4097) + ' 🌿 ';
    let request = 0;
    for (const [label, flags] of [
      ['cached', { cached: true }],
      ['fromHistory', { cached: true, fromHistory: true }],
      ['offlineDictionary', { cached: false, fromDictionary: true }],
    ]) {
      const send = (kind, fields) => emit('glance', { kind, id: request, ...fields });
      request++;
      send('source', { text: 'Tokyo', mode: flags.fromDictionary ? 'dict' : 'translate' });
      emit('glance', { kind: 'done', id: request, ...flags, targetLang: 'ja', localText: text,
        get ms() { assert.fail('local result read the service duration'); } });
      assert.equal(tr.textContent, text);
      assert.equal(tr['aria-busy'], 'false');
      assert.equal(tr.classList.contains('fade'), flags.cached);
      assert.equal(id('skeleton').hidden, true);
      assert.equal(id('status').textContent, messages[label][column]);
      assert.equal(id('status').title === 'dictionary.tsv', !!flags.fromDictionary);
      for (const action of ['copy', 'speak-translation', 'explain']) assert.equal(id('btn-' + action).disabled, false);
      send('delta', { text: 'late' });
      send('done', { localText: 'duplicate' });
      send('error', { id: request - 1, message: 'translationUnavailable' });
      renderFrame();
      assert.equal(id('error').hidden, true);
      assert.equal(tr.textContent, text);
    }
  }
});

test('copy, shortcut and collection reuse the trimmed local result in every locale', async () => {
  for (const ui_lang of locales) {
    const copies = [], glosses = [];
    const { id, emit, keydown, window } = await start('index', { ui_lang }, {
      copy: ({ text }) => copies.push(text),
      lexicon_add_manual: ({ word, gloss }) => {
        glosses.push(gloss);
        return { word, isNew: true };
      },
    });
    window.getSelection = () => null;
    const expected = '東京\n' + '語'.repeat(4097) + ' 🌿';
    emit('glance', { kind: 'source', id: 1, mode: 'dict', text: 'Tokyo' });
    emit('glance', { kind: 'done', id: 1, fromDictionary: true, localText: '  ' + expected + '\n' });
    Object.defineProperty(id('translation'), 'textContent', {
      get() { assert.fail('read back a complete result'); },
    });
    await id('btn-copy').click();
    assert.equal(keydown('c', { metaKey: true }), true);
    await id('btn-collect').click();
    assert.deepEqual(copies, [expected, expected]);
    assert.deepEqual(glosses, [expected]);
  }
});

for (const state of ['partial', 'completed']) {
  test(`returning from a local lookup restores the ${state} stream including its queued tail`, async () => {
    const copies = [], glosses = [];
    const { id, emit, renderFrame, window } = await start('index', {}, {
      copy: ({ text }) => copies.push(text),
      retranslate: () => 2,
      lexicon_add_manual: ({ word, gloss }) => {
        glosses.push(gloss);
        return { word, isNew: true };
      },
    });
    window.getSelection = () => null;
    emit('glance', { kind: 'source', id: 1, mode: 'translate', text: 'Tokyo station' });
    emit('glance', { kind: 'delta', id: 1, text: '  東京' });
    emit('glance', { kind: 'delta', id: 1, text: '駅\n' });
    assert.equal(id('translation').textContent, '  東京');
    if (state === 'completed') {
      emit('glance', { kind: 'done', id: 1, text: '', targetLang: 'ja' });
      await id('btn-copy').click();
      assert.deepEqual(copies, ['東京駅']);
    }
    id('source-view').querySelector('.w').click();
    emit('glance', { kind: 'retranslating', id: 2 });
    emit('glance', { kind: 'done', id: 2, fromDictionary: true, localText: '東京' });
    await id('btn-copy').click();
    id('btn-back').click();
    renderFrame();
    assert.equal(id('translation').textContent, '  東京駅\n');
    assert.equal(id('btn-speak-translation').disabled, state === 'partial');
    await id('btn-copy').click();
    await id('btn-collect').click();
    assert.deepEqual(copies.slice(-2), ['東京', '東京駅']);
    assert.deepEqual(glosses, ['東京駅']);
  });
}

test('a direct local hit skips stream cleanup, but a visible partial reply and its tail are replaced', async () => {
  const { main, emit, tr } = await setup();
  const status = main.id('status');
  const remove = tr.classList.remove;
  const removed = [];
  tr.classList.remove = (...names) => { removed.push(...names); remove(...names); };
  Object.defineProperty(status, 'title', {
    get: () => assert.fail('read service title'), set: () => assert.fail('unchanged service title'),
  });
  const local = id => main.emit('glance', { kind: 'done', id, cached: true, localText: 'Complete' });
  local(1);
  assert.deepEqual(removed, []);
  emit('source', 2, 'Next');
  emit('delta', 2, 'Partial');
  emit('delta', 2, ' tail');
  local(2);
  main.renderFrame();
  assert.equal(tr.textContent, 'Complete');
  assert.equal(tr['aria-busy'], 'false');
  assert.equal(tr.classList.contains('fade'), true);
});

test('a queued frame cannot overwrite a local reply and a late local reply cannot undo an offline failure', async () => {
  const { main, emit, tr } = await setup();
  emit('delta', 1, 'old');
  emit('delta', 1, 'queued');
  emit('source', 2, 'Current');
  const local = (id, localText) => main.emit('glance', { kind: 'done', id, localText, cached: true });
  local(1, 'stale');
  local(2, 'local');
  main.renderFrame();
  assert.equal(tr.textContent, 'local');
  emit('source', 3, 'Retry me');
  main.emit('glance', { kind: 'error', id: 3, message: 'translationUnavailable' });
  local(3, 'too late');
  assert.equal(tr.textContent, '');
  assert.equal(main.id('source').value, 'Retry me');
  assert.equal(main.id('btn-err-retry').hidden, false);
  assert.equal(main.id('btn-speak-translation').disabled, true);
});

test('a frame drained by an interruption does not touch the DOM again', async () => {
  const { main, emit, tr, skeleton } = await setup();
  emit('delta', 1, 'partial');
  emit('delta', 1, ' tail');
  main.emit('glance', { kind: 'error', id: 1, message: 'translationUnavailable' });
  assert.equal(skeleton.hidden, true);
  Object.defineProperty(skeleton, 'hidden', { get: () => assert.fail('empty frame read the skeleton') });
  main.renderFrame();
  assert.equal(tr.textContent, '');
  assert.equal(main.id('btn-err-retry').hidden, false);
});

test('replacement sources and local hits track waiting without reading the skeleton or alert', async () => {
  const { main, emit, tr, skeleton } = await setup();
  const changes = [];
  Object.defineProperty(skeleton, 'hidden', {
    get() { assert.fail('read skeleton'); }, set(value) { changes.push(value); },
  });
  Object.defineProperty(main.id('error'), 'hidden', {
    get() { assert.fail('read alert'); }, set() { assert.fail('changed alert'); },
  });
  emit('source', 2, 'Replacement');
  emit('delta', 2, '  ');
  emit('delta', 2, 'Partial');
  emit('delta', 2, ' tail');
  emit('source', 3, 'Another');
  emit('delta', 3, '\t');
  main.renderFrame();
  assert.equal(tr.textContent, '');
  const localText = ' \n' + '漢'.repeat(1364) + '\r\n';
  main.emit('glance', { kind: 'done', id: 3, localText, cached: true, fromHistory: true });
  emit('delta', 3, 'late');
  main.renderFrame();
  assert.equal(tr.textContent, localText);
  assert.deepEqual(changes, [true, false, true]);
});

async function setup() {
  const main = await start('index', {});
  const emit = (kind, id, text) => main.emit('glance', { kind, id, text, mode: 'translate' });
  emit('source', 1, 'A sample.');
  return { main, emit, tr: main.id('translation'), skeleton: main.id('skeleton') };
}

test('the cursor requires a busy translation with visible text', () => {
  const cursor = /\.translation\[aria-busy="true"\]:not\(:empty\)::after\s*\{[^}]*content:\s*""/;
  assert.ok(cursor.test(read('style.css')));
});

test('the first nonblank delta is in the DOM immediately, later deltas share a frame', async () => {
  const { main, emit, tr, skeleton } = await setup();
  emit('delta', 1, '');
  emit('delta', 1, ' \n');
  main.renderFrame();
  assert.equal(skeleton.hidden, false);
  assert.equal(tr.textContent, '');
  emit('delta', 1, '译');
  assert.equal(skeleton.hidden, true);
  assert.equal(tr['aria-busy'], 'true');
  assert.equal(tr.textContent, ' \n译');
  assert.equal(main.id('btn-copy').disabled, true);
  emit('delta', 1, '文');
  emit('delta', 1, '。');
  assert.equal(tr.textContent, ' \n译');
  main.renderFrame();
  assert.equal(tr.textContent, ' \n译文。');
  emit('delta', 1, '!');
  emit('done', 1);
  assert.equal(tr.textContent, ' \n译文。!');
  assert.equal(tr['aria-busy'], 'false');
  assert.equal(main.id('btn-copy').disabled, false);
  main.renderFrame();
  assert.equal(tr.textContent, ' \n译文。!');
});

test('the first visible text skips the tail lookup and later frames reuse its node in every locale', async () => {
  for (const ui_lang of locales) {
    const main = await start('index', { ui_lang });
    const tr = main.id('translation');
    const send = (kind, text) => main.emit('glance', { kind, id: 1, text, mode: 'translate' });
    send('source', 'A sample.');
    let tail = tr.lastChild;
    let reads = 0;
    Object.defineProperty(tr, 'lastChild', {
      get() { reads++; return tail; },
      set(node) { tail = node; },
    });
    send('delta', '\u3000');
    send('delta', '译🌿');
    assert.equal(reads, 0);
    assert.equal(tr.textContent, '\u3000译🌿');
    const first = tail;
    send('delta', '文');
    main.renderFrame();
    assert.equal(reads, 1);
    assert.equal(tail, first);
    assert.equal(tr.textContent, '\u3000译🌿文');
  }
});

test('old frames and stale deltas cannot reveal or consume a new stream prefix', async () => {
  const { main, emit, tr, skeleton } = await setup();
  emit('delta', 1, 'Old');
  emit('delta', 1, ' queued');
  emit('source', 2, 'New');
  emit('delta', 1, 'late');
  emit('delta', 2, '\t');
  main.renderFrame();
  assert.equal(skeleton.hidden, false);
  assert.equal(tr.textContent, '');
  emit('delta', 2, 'New');
  assert.equal(tr.textContent, '\tNew');
  emit('delta', 2, ' tail');
  emit('source', 3, 'Third');
  emit('delta', 3, '🌿');
  assert.equal(tr.textContent, '🌿');
  main.renderFrame();
  assert.equal(tr.textContent, '🌿');
});
