const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start, flush } = require('./ui-harness.js');

async function setup(overrides = {}, ui_lang = 'en') {
  const main = await start('index', { ui_lang }, { retranslate: () => 2, ...overrides });
  const emit = (kind, text, id = 1, extra) =>
    main.emit('glance', { kind, text, id, mode: 'translate', ...extra });
  const result = main.id('result'), source = main.id('source-view');
  const position = () => [result.scrollTop, source.scrollTop];
  return { ...main, emit, result, source, position, tr: main.id('translation') };
}

test('focus and collection update only changed word groups and preserve selection nodes', async () => {
  let known = ['river'];
  const { emit, source, result, position, window, document } = await setup({
    window_focus_snapshot: () => ({ revision: 1, words: known, due: 2 }),
  });
  const text = 'Rivers flow, rivers flow. <plain> 中文與中文。\n'.repeat(20);
  emit('source', text);
  const original = [...source.children];
  const classes = () => source.children.slice(0, 5).map(node => node.className);
  assert.deepEqual(classes(), ['w known', 'w', 'w known', 'w', 'w']);
  result.scrollTop = 204;
  source.scrollTop = 93;
  window.getSelection = () => ({ isCollapsed: false, anchorNode: original[1] });
  let spans = 0;
  const create = document.createElement;
  document.createElement = tag => { if (tag === 'span') spans++; return create(tag); };
  emit('collected', '', 1, { word: 'flow', encounters: 2 });
  assert.deepEqual(classes(), ['w known', 'w known', 'w known', 'w known', 'w']);
  known = ['plain'];
  window.dispatchEvent({ type: 'focus' });
  await flush();
  assert.deepEqual(classes(), ['w', 'w', 'w', 'w', 'w known']);
  assert.equal(spans, 0);
  assert.ok(original.every((node, i) => source.children[i] === node));
  assert.equal(source.textContent, text);
  assert.deepEqual(position(), [204, 93]);
});

test('new cards start at the top, streaming keeps the reading position and bounds text nodes', async () => {
  const { result, source, emit, renderFrame, tr, position, id } = await setup();
  emit('source', 'First');
  result.scrollTop = 212;
  source.scrollTop = 48;
  emit('source', '原文'.repeat(600), 2);
  assert.deepEqual(position(), [0, 0]);
  const append = tr.append.bind(tr);
  let writes = 0;
  tr.append = data => { writes++; append(data); };
  const chunk = '🌿<plain>\n'.repeat(10);
  emit('delta', chunk, 2);
  assert.equal(tr.textContent, chunk);
  result.scrollTop = 199;
  source.scrollTop = 31;
  for (let i = 0; i < 95; i++) {
    emit('delta', chunk, 2);
    renderFrame();
  }
  emit('delta', '尾', 2);
  emit('done', '', 2);
  renderFrame();
  assert.equal(tr.textContent, chunk.repeat(96) + '尾');
  assert.ok(writes > 0 && writes <= 4, 'adjacent frames should share a text node');
  assert.deepEqual(position(), [199, 31]);
  assert.equal(id('btn-copy').disabled, false);
  emit('recognizing', '', 3);
  assert.deepEqual(position(), [0, 0]);
  assert.equal(tr.textContent, '');
});

test('back restores both scroll offsets and a queued translation even before lookup completes', async () => {
  for (const locale of ['en', 'zh-CN', 'zh-TW']) {
    const main = await setup({}, locale);
    const { source, result, tr, emit, id, position } = main;
    const text = 'Read this sentence. Then read another.\n'.repeat(24);
    emit('source', text);
    emit('delta', '正文'.repeat(400));
    emit('delta', ' tail');
    result.scrollTop = 311.5;
    source.scrollTop = 87;
    source.children[1].click();
    emit('retranslating', '', 2);
    assert.deepEqual(position(), [0, 0]);
    id('btn-back').click();
    await flush();
    emit('delta', 'late', 2);
    emit('done', '', 2);
    emit('error', '', 2, { message: 'translationUnavailable' });
    main.renderFrame();
    assert.equal(id('skeleton').hidden, true);
    assert.equal(id('error').hidden, true);
    assert.equal(source.textContent, text);
    assert.equal(tr.textContent, '正文'.repeat(400) + ' tail');
    assert.deepEqual(position(), [311.5, 87]);
    emit('source', 'Next', 3);
    emit('delta', 'next', 3);
    assert.equal(tr.textContent, 'next');
    assert.deepEqual(position(), [0, 0]);
  }
});

test('explanation returns to the same scrolled card with its word hits', async () => {
  const { source, result, emit, id, position, tr } = await setup();
  emit('source', 'Rivers flow.\n'.repeat(80));
  emit('hits', '', 1, { hits: [{ word: 'rivers', gloss: '河流', encounters: 3 }] });
  emit('delta', '河流'.repeat(500));
  emit('done');
  result.scrollTop = 320;
  source.scrollTop = 70;
  id('btn-explain').click();
  emit('retranslating', '', 2);
  emit('delta', 'Explain', 2);
  emit('done', '', 2);
  assert.deepEqual(position(), [0, 0]);
  id('btn-back').click();
  assert.deepEqual(position(), [320, 70]);
  assert.equal(id('hits').querySelector('.hit').querySelector('.n').textContent, 3);
  assert.equal(tr.textContent, '河流'.repeat(500));
});

test('opening history starts a separate card and drops pending lookup events', async () => {
  const { emit, result, source, position, id, tr, document } = await setup({
    lexicon_list: () => [],
    history_list: () => ({ revision: 0, entries: [{ id: '1', source: 'Saved', result: '存档', mode: 'subtitle', ts: 1 }] }),
  });
  emit('source', 'Previous sentence.');
  source.firstElementChild.click();
  emit('retranslating', '', 2);
  emit('delta', 'pending', 2);
  result.scrollTop = 94;
  source.scrollTop = 36;
  await id('btn-book').click();
  await document.querySelectorAll('.seg button')[1].click();
  id('lex-list').firstElementChild.ondblclick();
  emit('delta', 'late', 2);
  emit('done', '', 2);
  assert.deepEqual(position(), [0, 0]);
  assert.equal(tr.textContent, '存档');
  assert.equal(source.textContent, 'Saved');
  assert.equal(id('btn-back').hidden, true);
  assert.equal(id('skeleton').hidden, true);
  assert.equal(id('chip').textContent, 'Translate');
});

test('large mixed sources preserve word offsets across insertion batches', async () => {
  let lookup;
  const { emit, source } = await setup({ retranslate: args => { lookup = args; return 2; } });
  const text = '树 tree. '.repeat(2050) + 'Final river’s bend.';
  emit('source', text);
  assert.equal(source.textContent, text);
  assert.equal(source.children.length, 2053);
  emit('collected', '', 1, { word: 'tree', encounters: 3 });
  assert.equal(source.children[2049].className, 'w known');
  source.children[2051].click();
  assert.equal(lookup.text, 'river');
  assert.equal(lookup.context, 'Final river’s bend.');
});
