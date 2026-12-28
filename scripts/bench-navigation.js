// Offline comparison of the real key handlers. No IPC, layout or native focus.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { start } = require('../tests/ui-harness.js');
const before = readFileSync(0, 'utf8');
const warmup = 20, samples = 101, batch = 32;

async function fixture(count, baseline) {
  const rows = Array.from({ length: count }, (_, id) => ({
    id, source: 'item ' + id, result: 'text', mode: 'translate', ts: 0,
  }));
  const page = await start('index', {}, {
    lexicon_list: () => [], history_list: () => baseline ? rows : { revision: 0, entries: rows },
  }, undefined, baseline ? before : undefined);
  await page.emit('open-lexicon');
  await page.id('tab-history').click();
  const list = page.id('lex-list');
  assert.equal(list.children.length, count);
  let scans = 0;
  // A flat fixture: all matches are direct children. Avoid timing recursive
  // traversal of the test harness's JS objects as a browser selector engine.
  list.querySelectorAll = selector => {
    if (selector !== '.lex-item') throw Error('unexpected selector');
    scans++;
    return list.children.filter(row => row.classList.contains('lex-item'));
  };
  const targets = list.children.map(row => baseline ? row : row.firstElementChild);
  targets[0].focus();
  const times = [];
  return {
    run(i) {
      const forward = i % 2 === 0;
      const key = forward ? 'ArrowDown' : 'ArrowUp';
      const initial = scans;
      const t = process.hrtime.bigint();
      for (let j = 0; j < batch; j++) page.keydown(key);
      const elapsed = Number(process.hrtime.bigint() - t);
      if (i >= warmup) times.push(elapsed / batch);
      assert.equal(page.document.activeElement, targets[forward ? batch : 0]);
      assert.equal(scans - initial, baseline ? batch : 0);
    },
    report() {
      times.sort((a, b) => a - b);
      const p = f => times[Math.ceil(times.length * f) - 1].toFixed(2);
      console.log([count, baseline ? 'base' : 'current', p(.5), p(.95), scans / ((samples + warmup) * batch)].join('\t'));
    },
  };
}

async function run() {
  assert.ok(before.length);
  console.log({ warmup, samples, batch });
  console.log('rows\tvariant\tp50_ns\tp95_ns\tlist_queries/key');
  for (const count of [40, 400]) {
    const a = await fixture(count, true);
    const b = await fixture(count, false);
    for (let i = 0; i < warmup + samples; i++) {
      (i % 2 ? b : a).run(i);
      (i % 2 ? a : b).run(i);
    }
    a.report();
    b.report();
  }
}
run().catch(error => { console.error(error.message); process.exitCode = 1; });
