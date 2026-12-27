const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./ui-harness.js');

async function setup() {
  const main = await start('index', {});
  const emit = (kind, id, text) => main.emit('glance', { kind, id, text, mode: 'translate' });
  emit('source', 1, 'A sample.');
  return { main, emit, tr: main.id('translation'), skeleton: main.id('skeleton') };
}

test('the first nonblank delta is in the DOM immediately, later deltas share a frame', async () => {
  const { main, emit, tr, skeleton } = await setup();
  emit('delta', 1, '');
  emit('delta', 1, ' \n');
  main.renderFrame();
  assert.equal(skeleton.hidden, false);
  assert.equal(tr.textContent, '');
  emit('delta', 1, '译');
  assert.equal(skeleton.hidden, true);
  assert.equal(tr.classList.contains('streaming'), true);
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
  assert.equal(tr.classList.contains('streaming'), false);
  assert.equal(main.id('btn-copy').disabled, false);
  main.renderFrame();
  assert.equal(tr.textContent, ' \n译文。!');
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
