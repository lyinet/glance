// Measure DOM availability in the actual event handler, with manually advanced frames.
// No clock time is added for frame waits. This cannot measure display or IPC latency.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { performance } = require('node:perf_hooks');
const { start } = require('../tests/ui-harness.js');

async function runner(script) {
  const main = await start('index', {}, {}, undefined, script);
  const tr = main.id('translation');
  let id = 0;
  return prefix => {
    main.emit('glance', { kind: 'source', id: ++id, mode: 'translate', text: 'A sample.' });
    if (prefix) main.emit('glance', { kind: 'delta', id, text: prefix });
    const first = { kind: 'delta', id, text: '译' };
    const start = performance.now();
    main.emit('glance', first);
    const deferred = !tr.textContent.trim();
    if (deferred) main.renderFrame();
    const elapsed = (performance.now() - start) * 1000;
    assert.equal(tr.textContent, prefix + '译');
    main.emit('glance', { kind: 'delta', id, text: '文' });
    main.emit('glance', { kind: 'done', id, ms: 1 });
    main.renderFrame();
    assert.equal(tr.textContent, prefix + '译文');
    return { elapsed, deferred };
  };
}

function stats(samples) {
  const times = samples.map(row => row.elapsed).sort((a, b) => a - b);
  const at = p => times[Math.ceil(times.length * p) - 1].toFixed(2);
  return at(0.5) + '/' + at(0.95) + ' us, deferred ' + samples.filter(row => row.deferred).length +
    '/' + samples.length;
}

(async () => {
  const baseline = readFileSync(0, 'utf8');
  assert.ok(baseline);
  const reverse = process.argv[2] === '--reverse';
  const before = await runner(reverse ? undefined : baseline);
  const after = await runner(reverse ? baseline : undefined);
  for (const prefix of ['', ' ']) {
    const old = [], current = [];
    for (let i = -64; i < 501; i++) {
      let a, b;
      if (i % 2) { b = after(prefix); a = before(prefix); }
      else { a = before(prefix); b = after(prefix); }
      if (i >= 0) { old.push(a); current.push(b); }
    }
    const name = prefix ? 'prefix' : 'direct';
    console.log('mock_dom_js_' + name + ' p50/p95 | ' + stats(old) + ' -> ' + stats(current));
  }
})();
