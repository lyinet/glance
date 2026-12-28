// Compare actual focus listeners with ready-to-use mock responses in the same DOM harness.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { start } = require('../tests/ui-harness.js');
const baseline = readFileSync(0, 'utf8');
const warm = 10, pairs = 101;

async function runner(size, change, before) {
  const words = Array.from({ length: size }, (_, i) => 'term' + String(i).padStart(5, '0'));
  if (size) words[0] = 'river';
  const alternate = ['flow', ...words.slice(1)];
  let revision = 1, calls = 0;
  const due = Math.ceil(size / 3);
  const page = await start('index', {}, {
    check_screen_permission() { calls++; return true; },
    review_count() { calls++; return due; },
    lexicon_words() { calls++; return revision % 2 ? words : alternate; },
    window_focus_snapshot(args) {
      calls++;
      return args.revision === revision ? { revision, due }
        : { revision, due, words: revision % 2 ? words : alternate };
    },
  }, undefined, before ? baseline : undefined);
  const view = page.id('source-view');
  page.emit('glance', { kind: 'source', id: 1, mode: 'translate', text: 'Rivers flow. '.repeat(40) });
  const original = [...view.children];
  assert.equal(original.length, 80);
  view.scrollTop = 48;
  return async () => {
    if (change) revision++;
    calls = 0;
    const t = process.hrtime.bigint();
    page.window.dispatchEvent({ type: 'focus' });
    // Drain the async mock IPC and VM promise jobs on both sides.
    for (let step = 0; step < 4; step++) await Promise.resolve();
    const elapsed = Number(process.hrtime.bigint() - t) / 1000;
    assert.equal(calls, before ? 3 : 2);
    assert.equal(view.scrollTop, 48);
    assert.equal(page.id('due-badge').hidden, !due);
    if (due) assert.equal(page.id('due-badge').textContent, due > 99 ? '99+' : String(due));
    for (const [i, node] of original.entries()) {
      assert.equal(view.children[i], node);
      const match = size > 0 && i % 2 !== revision % 2;
      assert.equal(node.className, match ? 'w known' : 'w');
    }
    return elapsed;
  };
}

function stats(times) {
  times.sort((a, b) => a - b);
  return [0.5, 0.95].map(p => times[Math.ceil(pairs * p) - 1].toFixed(2)).join('/');
}

async function bench(size, change) {
  const runners = [await runner(size, change, true), await runner(size, change, false)];
  const rows = [[], []];
  for (let i = 0; i < warm + pairs; i++) {
    for (const j of [i % 2, 1 - i % 2]) {
      const time = await runners[j]();
      if (i >= warm) rows[j].push(time);
    }
  }
  const label = change ? 'Replace / 替换 / 替換' : 'Reuse / 复用 / 重用';
  console.log(label, size, rows.map(stats).join(' → '));
}

(async () => {
  assert.ok(baseline);
  console.log('JS · mock DOM / 模拟 / 模擬 · µs p50/p95 · 10 + 101');
  for (const n of [0, 200, 5000]) await bench(n, false);
  await bench(5000, true);
})();
