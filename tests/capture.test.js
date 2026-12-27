const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./ui-harness.js');

const long = 'We followed the river. 繁體中文与简体中文。\n'.repeat(24);

async function setup() {
  const frames = [], words = [], lookups = [];
  const main = await start('index', {}, {
    capture_source_frame: args => frames.push({ ...args }),
    retranslate: args => { lookups.push({ ...args }); return 99; },
  });
  const create = main.document.createElement;
  main.document.createElement = tag => {
    const node = create(tag);
    if (tag === 'span') words.push(node);
    return node;
  };
  const source = (id, text, extra) => main.emit('glance',
    { kind: 'source', mode: 'translate', id, text, ocrMs: 10, ...extra });
  return { ...main, source, frames, words, lookups, view: main.id('source-view') };
}

test('long captures show full text before markup and use the latest known words', async () => {
  const main = await setup();
  main.source(1, long, { ocrMs: 0 }); // a sub-millisecond capture is still a capture
  assert.equal(main.view.textContent, long);
  assert.equal(main.id('source').value, long);
  main.emit('glance', { kind: 'collected', id: 1, word: 'river', encounters: 1 });
  main.renderFrame();
  assert.equal(main.words.length, 0);
  main.renderFrame();
  assert.equal(main.view.textContent, long);
  assert.equal(main.words.length, 4 * 24);
  assert.equal(main.words[3].className, 'w known');
  assert.equal(main.words[0].className, 'w');
  main.words[3].onclick();
  assert.deepEqual(main.lookups, [{ text: 'river', mode: 'dict', context: 'We followed the river.' }]);
  assert.deepEqual(main.frames, []);
});

test('replacements invalidate either scheduled frame, including edits and identical text', async () => {
  const main = await setup();
  main.source(1, long);
  main.source(2, long);
  main.renderFrame();
  main.source(3, 'Short');
  assert.equal(main.words.length, 1);
  main.renderFrame();
  assert.equal(main.words.length, 1);
  assert.equal(main.view.textContent, 'Short');
  main.source(4, long);
  main.renderFrame();
  main.id('btn-edit').onclick();
  main.id('source').value = 'Edited';
  main.id('btn-edit').onclick();
  main.renderFrame();
  assert.equal(main.view.textContent, 'Edited');
  assert.equal(main.words.length, 2);
  main.source(5, long, { ocrMs: null }); // clipboard
  assert.equal(main.words.length, 2 + 4 * 24);
});

test('a selection made on the first frame survives until it is cleared', async () => {
  const main = await setup();
  let resume;
  main.document.addEventListener = (name, cb) => { if (name === 'selectionchange') resume = cb; };
  main.window.getSelection = () => ({ isCollapsed: false, anchorNode: main.view });
  main.view.contains = node => node === main.view;
  main.source(1, long);
  main.renderFrame();
  main.renderFrame();
  assert.equal(main.words.length, 0);
  main.window.getSelection = () => ({ isCollapsed: true });
  resume();
  assert.equal(main.view.textContent, long);
  assert.equal(main.words.length, 4 * 24);
});

test('capture benchmark acknowledges only a visible current source, once and by id', async () => {
  const main = await setup();
  const bench = (id, text) => main.source(id, text, { captureBench: true });
  bench(1, long);
  assert.deepEqual(main.frames, []);
  main.emit('glance', { kind: 'recognizing', id: 2 });
  main.renderFrame();
  bench(2, '  ');
  main.renderFrame();
  bench(3, 'Hidden');
  main.document.hidden = true;
  main.renderFrame();
  main.document.hidden = false;
  bench(4, long);
  assert.equal(main.id('skeleton').hidden, true);
  assert.equal(main.view.textContent, long);
  assert.deepEqual(main.frames, []);
  main.renderFrame();
  assert.deepEqual(main.frames, [{ id: 4 }]);
  main.renderFrame();
  main.source(5, 'Normal');
  main.renderFrame();
  assert.deepEqual(main.frames, [{ id: 4 }]);
  assert.deepEqual(main.lookups, []);
});

test('language estimate belongs to one capture, including sub-millisecond and stale events', async () => {
  const main = await setup();
  const label = main.id('src-language');
  main.source(2, '今日はいい天気です', { detectedLanguage: 'ja-JP', ocrMs: 0 });
  assert.equal(label.hidden, false);
  assert.equal(label.textContent, 'Likely Japanese');
  main.source(1, 'alt', { detectedLanguage: 'de-DE' });
  assert.equal(label.textContent, 'Likely Japanese');
  for (const [i, options] of [
    { detectedLanguage: 'unknown' }, { detectedLanguage: 'fr-FR', ocrMs: null },
    { detectedLanguage: '__proto__' }, {}, { detectedLanguage: null },
  ].entries()) {
    main.source(i + 3, 'sample', options);
    assert.equal(label.hidden, true);
    assert.equal(label.textContent, '');
  }
  main.source(8, 'Bonjour', { detectedLanguage: 'fr-FR' });
  main.emit('glance', { kind: 'recognizing', id: 9 });
  assert.equal(label.hidden, true);
});

test('word lookup hides the estimate, returning restores it and editing clears it', async () => {
  const main = await setup();
  const label = main.id('src-language');
  main.source(1, 'Hello world', { detectedLanguage: 'en-US' });
  main.words[0].onclick();
  assert.equal(label.hidden, true);
  main.id('btn-back').onclick();
  assert.equal(label.textContent, 'Likely English');
  main.id('btn-edit').onclick();
  main.id('btn-edit').onclick();
  assert.equal(label.textContent, 'Likely English');
  main.id('btn-edit').onclick();
  main.id('source').value = 'Bonjour';
  main.id('source').oninput();
  assert.equal(label.hidden, true);
  main.id('btn-edit').onclick();
  assert.equal(label.hidden, true);
});
